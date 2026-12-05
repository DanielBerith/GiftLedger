import { switchActive } from "../common/active.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Formats } from "../common/formats.js";
import { Guard } from "../common/guard.js";
import { checkedAmount } from "../common/money.js";
import { hasAtMostDecimals, round } from "../common/numbers.js";

export interface ProgrammeTerms {
  name: string;
  /** Months from activation until a card expires. */
  expiryMonths: number;
  /** The least and most one activation or top-up can load. */
  minLoad: number;
  maxLoad: number;
  /** The most a card can hold. */
  maxBalance: number;
  /** A card whose balance falls to this or below, but not to zero, is announced as low; 0 for never. */
  lowBalanceAt: number;
}

export interface ProgrammeState extends ProgrammeTerms {
  id: number;
  version: number;
  code: string;
  isActive: boolean;
}

/** A kind of card and its limits. Changed limits apply to the next operation on every card; expiry dates stay. */
export class Programme extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly MaxExpiryMonths = 120;

  readonly state: Readonly<ProgrammeState>;
  readonly #state: ProgrammeState;

  private constructor(state: ProgrammeState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, terms: ProgrammeTerms): Programme {
    return new Programme({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Programme.CodeMaxLength),
      ...checkedTerms(terms),
      isActive: true,
    });
  }

  static restore(state: ProgrammeState): Programme {
    return new Programme(state);
  }

  get code(): string {
    return this.#state.code;
  }

  change(terms: ProgrammeTerms): void {
    Object.assign(this.#state, checkedTerms(terms));
  }

  setActive(isActive: boolean): void {
    this.#state.isActive = switchActive(this.#state.isActive, isActive, "Programme", this.code);
  }

  /** New cards are issued, activated and topped up on an active programme only; the cards it has keep working. */
  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("programme_inactive", `Programme ${this.code} is inactive.`);
    }
  }

  /** Checks money loaded onto a card holding <balance>: an activation or a top-up. */
  checkLoad(amount: number, balance: number): void {
    const { minLoad, maxLoad } = this.#state;
    checkedAmount(amount, "Amount");
    if (amount < minLoad || amount > maxLoad) {
      throw new BusinessRuleError(
        "invalid_load",
        `A load on programme ${this.code} is from ${Formats.amount(minLoad)} to ${Formats.amount(maxLoad)}.`,
        {
          extensions: { minLoad, maxLoad },
        },
      );
    }
    this.checkRoom(amount, balance);
  }

  /** Checks that <amount> more fits on a card holding <balance>. */
  checkRoom(amount: number, balance: number): void {
    const room = Math.max(0, round(this.#state.maxBalance - balance));
    if (amount > room) {
      throw new BusinessRuleError(
        "balance_limit",
        `A card on programme ${this.code} holds at most ${Formats.amount(this.#state.maxBalance)}; this one can take ${Formats.amount(room)} more.`,
        { extensions: { room } },
      );
    }
  }
}

function checkedTerms(terms: ProgrammeTerms): ProgrammeTerms {
  const minLoad = checkedAmount(terms.minLoad, "Minimum load");
  const maxLoad = checkedAmount(terms.maxLoad, "Maximum load");
  const maxBalance = checkedAmount(terms.maxBalance, "Maximum balance");
  if (minLoad > maxLoad || maxLoad > maxBalance) {
    throw new BusinessRuleError(
      "invalid_limits",
      "The minimum load can't be above the maximum load, nor the maximum load above the maximum balance.",
    );
  }
  const low = terms.lowBalanceAt;
  if (!Number.isFinite(low) || low < 0 || low >= maxBalance || !hasAtMostDecimals(low, 2)) {
    throw new BusinessRuleError("invalid_limits", "The low-balance mark is from 0 up to less than the maximum balance.");
  }
  return {
    name: Guard.text(terms.name, "Name", Programme.NameMaxLength),
    expiryMonths: Guard.range(terms.expiryMonths, "Expiry months", 1, Programme.MaxExpiryMonths),
    minLoad,
    maxLoad,
    maxBalance,
    lowBalanceAt: low,
  };
}
