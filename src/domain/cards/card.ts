import { addMonths, dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Formats } from "../common/formats.js";
import { Guard } from "../common/guard.js";
import { checkedAmount } from "../common/money.js";
import { round, sumBy } from "../common/numbers.js";
import { StatusTransitions } from "../common/status-transitions.js";
import type { Programme } from "../programmes/programme.js";

export const CardStatuses = ["Inactive", "Active", "Blocked", "Expired"] as const;
export type CardStatus = (typeof CardStatuses)[number];

export const EntryKinds = ["Activation", "TopUp", "Redemption", "Refund", "TransferIn", "TransferOut", "Expiry"] as const;
export type EntryKind = (typeof EntryKinds)[number];

/** A movement of money on a card. The card's balance is the sum of its entries. */
export interface LedgerEntryState {
  kind: EntryKind;
  /** Positive when money comes onto the card, negative when it leaves. */
  amount: number;
  balanceAfter: number;
  occurredAt: string;
  /** The idempotency key of the operation; none for an expiry. */
  operationKey: string | null;
  reference: string | null;
  /** The other card of a transfer. */
  counterpartCardId: number | null;
  /** The redemption a refund gives back. */
  refundOf: number | null;
}

export class LedgerEntry extends Entity {
  readonly state: Readonly<LedgerEntryState>;

  constructor(id: number, state: LedgerEntryState) {
    super(id);
    this.state = { ...state };
  }
}

export interface CardState {
  id: number;
  version: number;
  programmeId: number;
  code: string;
  status: CardStatus;
  issuedAt: string;
  activatedAt: string | null;
  /** The last day the card can be used, set on activation. */
  expiresOn: DateOnly | null;
  /** Why the card was last blocked or unblocked. */
  statusReason: string | null;
  expiredOn: DateOnly | null;
}

/** What an operation needs to know besides the money: its key, a reference and the time. */
export interface Operation {
  key: string;
  reference: string | null;
  now: Date;
}

export interface CardActivated extends DomainEvent {
  readonly type: "CardActivated";
  readonly cardId: number;
  readonly programmeId: number;
  readonly amount: number;
  readonly expiresOn: DateOnly;
}

export interface CardRedeemed extends DomainEvent {
  readonly type: "CardRedeemed";
  readonly cardId: number;
  readonly amount: number;
  readonly balance: number;
  readonly reference: string | null;
}

export interface BalanceLow extends DomainEvent {
  readonly type: "BalanceLow";
  readonly cardId: number;
  readonly balance: number;
  readonly lowBalanceAt: number;
}

export interface CardExpired extends DomainEvent {
  readonly type: "CardExpired";
  readonly cardId: number;
  readonly expiresOn: DateOnly;
  /** The balance the card still held, written off. */
  writtenOff: number;
}

export class Card extends AggregateRoot {
  static readonly ReasonMaxLength = 200;
  static readonly ReferenceMaxLength = 60;
  static readonly Transitions = new StatusTransitions<CardStatus>("Card")
    .allow("Inactive", "Active")
    .allow("Active", "Blocked", "Expired")
    .allow("Blocked", "Active", "Expired");

  readonly state: Readonly<CardState>;
  readonly #state: CardState;
  #entries: LedgerEntry[];

  private constructor(state: CardState, entries: readonly LedgerEntry[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#entries = [...entries];
  }

  /** A new card on an active programme, with its code; it holds nothing until it is activated. */
  static issue(programme: Programme, code: string, now: Date): Card {
    programme.ensureActive();
    return new Card(
      {
        id: 0,
        version: 0,
        programmeId: programme.id,
        code,
        status: "Inactive",
        issuedAt: now.toISOString(),
        activatedAt: null,
        expiresOn: null,
        statusReason: null,
        expiredOn: null,
      },
      [],
    );
  }

  static restore(state: CardState, entries: readonly LedgerEntry[]): Card {
    return new Card(state, entries);
  }

  get code(): string {
    return this.#state.code;
  }

  get entries(): readonly LedgerEntry[] {
    return this.#entries;
  }

  get balance(): number {
    return sumBy(this.#entries, (entry) => entry.state.amount);
  }

  /** The card's first load. It expires the programme's number of months later. */
  activate(programme: Programme, amount: number, operation: Operation): LedgerEntry {
    Card.Transitions.ensureCanTransition(this.#state.status, "Active");
    if (this.#state.activatedAt !== null) {
      throw new BusinessRuleError("already_activated", `Card ${this.code} was activated on ${this.#state.activatedAt.slice(0, 10)}.`);
    }
    this.#ensureOf(programme);
    programme.ensureActive();
    programme.checkLoad(amount, 0);
    const expiresOn = addMonths(dateOf(operation.now), programme.state.expiryMonths);
    Object.assign(this.#state, { status: "Active", activatedAt: operation.now.toISOString(), expiresOn });
    const entry = this.#add("Activation", amount, operation);
    const { programmeId } = this.#state;
    this.raise((): CardActivated => ({
      type: "CardActivated",
      occurredAt: operation.now,
      cardId: this.id,
      programmeId,
      amount,
      expiresOn,
    }));
    return entry;
  }

  topUp(programme: Programme, amount: number, operation: Operation): LedgerEntry {
    this.#ensureUsable(operation.now);
    this.#ensureOf(programme);
    programme.ensureActive();
    programme.checkLoad(amount, this.balance);
    return this.#add("TopUp", amount, operation);
  }

  /** Pays <amount> from the card, in part or the whole balance. */
  redeem(programme: Programme, amount: number, operation: Operation): LedgerEntry {
    this.#ensureUsable(operation.now);
    this.#ensureOf(programme);
    this.#ensureCovers(checkedAmount(amount, "Amount"));
    const before = this.balance;
    const entry = this.#add("Redemption", -amount, operation);
    const balance = entry.state.balanceAfter;
    const { reference } = entry.state;
    this.raise((): CardRedeemed => ({ type: "CardRedeemed", occurredAt: operation.now, cardId: this.id, amount, balance, reference }));
    this.#announceIfLow(programme, before, operation.now);
    return entry;
  }

  /**
   * Gives back part or all of an earlier redemption of this card, such as for goods returned. It is not held to the
   * maximum balance or to an active programme: the money was on the card before.
   */
  refund(redemptionId: number, amount: number, operation: Operation): LedgerEntry {
    this.#ensureUsable(operation.now);
    checkedAmount(amount, "Amount");
    const redemption = this.#entries.find((entry) => entry.id === redemptionId && entry.state.kind === "Redemption");
    if (!redemption) {
      throw new BusinessRuleError("not_a_redemption", `Card ${this.code} has no redemption ${redemptionId}.`);
    }
    const refunded = sumBy(
      this.#entries.filter((entry) => entry.state.refundOf === redemptionId),
      (entry) => entry.state.amount,
    );
    const refundable = round(-redemption.state.amount - refunded);
    if (amount > refundable) {
      throw new BusinessRuleError("refund_too_large", `Redemption ${redemptionId} can have ${Formats.amount(refundable)} more refunded.`, {
        extensions: { refundable },
      });
    }
    return this.#add("Refund", amount, operation, { refundOf: redemptionId });
  }

  /** Moves <amount> to another card, whose programme must be active and limits what it can hold. */
  transferTo(
    target: Card,
    programme: Programme,
    targetProgramme: Programme,
    amount: number,
    operation: Operation,
  ): [LedgerEntry, LedgerEntry] {
    if (target.id === this.id) {
      throw new BusinessRuleError("same_card", "A transfer needs two different cards.");
    }
    this.#ensureUsable(operation.now);
    target.#ensureUsable(operation.now);
    this.#ensureOf(programme);
    target.#ensureOf(targetProgramme);
    targetProgramme.ensureActive();
    this.#ensureCovers(checkedAmount(amount, "Amount"));
    targetProgramme.checkRoom(amount, target.balance);
    const before = this.balance;
    const out = this.#add("TransferOut", -amount, operation, { counterpartCardId: target.id });
    const into = target.#add("TransferIn", amount, operation, { counterpartCardId: this.id });
    this.#announceIfLow(programme, before, operation.now);
    return [out, into];
  }

  block(reason: string): void {
    Card.Transitions.ensureCanTransition(this.#state.status, "Blocked");
    Object.assign(this.#state, { status: "Blocked", statusReason: Guard.text(reason, "Reason", Card.ReasonMaxLength) });
  }

  unblock(reason: string): void {
    if (this.#state.status !== "Blocked") {
      throw new BusinessRuleError("not_blocked", `Card ${this.code} is not blocked.`);
    }
    Object.assign(this.#state, { status: "Active", statusReason: Guard.text(reason, "Reason", Card.ReasonMaxLength) });
  }

  /** Expires a card whose last day has passed, writing off what it still holds; null when it is not due. */
  expire(now: Date): { expiresOn: DateOnly; writtenOff: number } | null {
    const { status, expiresOn } = this.#state;
    const today = dateOf(now);
    if ((status !== "Active" && status !== "Blocked") || expiresOn === null || today <= expiresOn) {
      return null;
    }
    Card.Transitions.ensureCanTransition(status, "Expired");
    const writtenOff = this.balance;
    if (writtenOff > 0) {
      this.#add("Expiry", -writtenOff, { key: null, reference: null, now });
    }
    Object.assign(this.#state, { status: "Expired", expiredOn: today });
    this.raise((): CardExpired => ({ type: "CardExpired", occurredAt: now, cardId: this.id, expiresOn, writtenOff }));
    return { expiresOn, writtenOff };
  }

  #add(
    kind: EntryKind,
    amount: number,
    { key, reference, now }: { key: string | null; reference: string | null; now: Date },
    link: Partial<Pick<LedgerEntryState, "counterpartCardId" | "refundOf">> = {},
  ): LedgerEntry {
    const entry = new LedgerEntry(0, {
      kind,
      amount,
      balanceAfter: round(this.balance + amount),
      occurredAt: now.toISOString(),
      operationKey: key,
      reference: Guard.optionalText(reference, "Reference", Card.ReferenceMaxLength),
      counterpartCardId: link.counterpartCardId ?? null,
      refundOf: link.refundOf ?? null,
    });
    this.#entries = [...this.#entries, entry];
    return entry;
  }

  #ensureOf(programme: Programme): void {
    if (programme.id !== this.#state.programmeId) {
      throw new Error(`Card ${this.code} is not on programme ${programme.code}.`);
    }
  }

  #ensureUsable(now: Date): void {
    const { status, expiresOn, statusReason } = this.#state;
    if (status === "Inactive") {
      throw new BusinessRuleError("card_inactive", `Card ${this.code} is not activated yet.`);
    }
    if (status === "Blocked") {
      throw new BusinessRuleError("card_blocked", `Card ${this.code} is blocked: ${statusReason ?? "no reason given"}.`);
    }
    if (status === "Expired" || (expiresOn !== null && dateOf(now) > expiresOn)) {
      throw new BusinessRuleError("card_expired", `Card ${this.code} expired after ${expiresOn ?? "its last day"}.`);
    }
  }

  #ensureCovers(amount: number): void {
    const balance = this.balance;
    if (amount > balance) {
      throw new BusinessRuleError(
        "insufficient_balance",
        `Card ${this.code} holds ${Formats.amount(balance)}, less than ${Formats.amount(amount)}.`,
        {
          extensions: { balance },
        },
      );
    }
  }

  #announceIfLow(programme: Programme, before: number, now: Date): void {
    const { lowBalanceAt } = programme.state;
    const balance = this.balance;
    if (lowBalanceAt > 0 && before > lowBalanceAt && balance <= lowBalanceAt && balance > 0) {
      this.raise((): BalanceLow => ({ type: "BalanceLow", occurredAt: now, cardId: this.id, balance, lowBalanceAt }));
    }
  }
}
