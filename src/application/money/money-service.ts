import type { z } from "zod";
import { Card, type LedgerEntry, type Operation } from "../../domain/cards/card.js";
import { MaxAmount } from "../../domain/common/money.js";
import { MoneyOperation, type OperationKind } from "../../domain/operations/money-operation.js";
import { cardDto, entryDto, type CardDto, type EntryDto } from "../cards/card-dtos.js";
import { id, number, object, optionalText, parse, text } from "../common/validation.js";
import { cardWith, programmeWith, type AppUnitOfWork, type Tx } from "../repositories.js";
import { once, type Outcome } from "./idempotency.js";

const IdempotencyHeader = "Idempotency-Key";

const keyPattern = /^[A-Za-z0-9._:-]*$/;

const keyRequest = object({
  [IdempotencyHeader]: text(MoneyOperation.KeyMaxLength).refine(
    (value) => keyPattern.test(value),
    "Can only contain letters, digits, dots, colons, dashes and underscores.",
  ),
});

const amount = () => number({ min: 0, max: MaxAmount, decimals: 2 });
const reference = () => optionalText(Card.ReferenceMaxLength);

const loadRequest = object({ amount: amount(), reference: reference() });
const refundRequest = object({ redemptionId: id(), amount: amount(), reference: reference() });
const transferRequest = object({ fromCardId: id(), toCardId: id(), amount: amount(), reference: reference() });

export interface Movement {
  operationKey: string;
  kind: OperationKind;
  card: CardDto;
  entry: EntryDto;
}

export interface Transfer {
  operationKey: string;
  kind: "Transfer";
  amount: number;
  from: { card: CardDto; entry: EntryDto };
  to: { card: CardDto; entry: EntryDto };
}

/** Every operation that moves money, each once per idempotency key and each in one transaction. */
export class MoneyService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  activate(actor: string, cardId: number, input: unknown, key: unknown): Promise<Outcome<Movement>> {
    return this.#onCard(actor, cardId, "Activation", loadRequest, input, key, (tx, card, request, operation) =>
      card.activate(programmeWith(tx, card.state.programmeId), request.amount, operation),
    );
  }

  topUp(actor: string, cardId: number, input: unknown, key: unknown): Promise<Outcome<Movement>> {
    return this.#onCard(actor, cardId, "TopUp", loadRequest, input, key, (tx, card, request, operation) =>
      card.topUp(programmeWith(tx, card.state.programmeId), request.amount, operation),
    );
  }

  redeem(actor: string, cardId: number, input: unknown, key: unknown): Promise<Outcome<Movement>> {
    return this.#onCard(actor, cardId, "Redemption", loadRequest, input, key, (tx, card, request, operation) =>
      card.redeem(programmeWith(tx, card.state.programmeId), request.amount, operation),
    );
  }

  refund(actor: string, cardId: number, input: unknown, key: unknown): Promise<Outcome<Movement>> {
    return this.#onCard(actor, cardId, "Refund", refundRequest, input, key, (_tx, card, request, operation) =>
      card.refund(request.redemptionId, request.amount, operation),
    );
  }

  transfer(actor: string, input: unknown, key: unknown): Promise<Outcome<Transfer>> {
    const operationKey = keyOf(key);
    const request = parse(transferRequest, input);
    return this.#uow.write(actor, (tx) =>
      once(tx, operationKey, "Transfer", request, () => {
        const from = cardWith(tx, request.fromCardId);
        const to = cardWith(tx, request.toCardId);
        const operation = { key: operationKey, reference: request.reference, now: tx.now };
        const [out, into] = from.transferTo(
          to,
          programmeWith(tx, from.state.programmeId),
          programmeWith(tx, to.state.programmeId),
          request.amount,
          operation,
        );
        tx.save();
        return {
          operationKey,
          kind: "Transfer" as const,
          amount: request.amount,
          from: { card: cardDto(tx, from), entry: entryDto(from, out) },
          to: { card: cardDto(tx, to), entry: entryDto(to, into) },
        };
      }),
    );
  }

  /** Checks the key first: without one a client can't safely send the request again. */
  #onCard<S extends z.ZodType<{ amount: number; reference: string | null }>>(
    actor: string,
    cardId: number,
    kind: OperationKind,
    schema: S,
    input: unknown,
    key: unknown,
    move: (tx: Tx, card: Card, request: z.output<S>, operation: Operation) => LedgerEntry,
  ): Promise<Outcome<Movement>> {
    const operationKey = keyOf(key);
    const request = parse(schema, input);
    return this.#uow.write(actor, (tx) =>
      once(tx, operationKey, kind, { cardId, ...request }, () => {
        const card = cardWith(tx, cardId);
        const entry = move(tx, card, request, { key: operationKey, reference: request.reference, now: tx.now });
        tx.save();
        return { operationKey, kind, card: cardDto(tx, card), entry: entryDto(card, entry) };
      }),
    );
  }
}

function keyOf(key: unknown): string {
  return parse(keyRequest, { [IdempotencyHeader]: key })[IdempotencyHeader];
}
