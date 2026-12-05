import { z } from "zod";
import { cardCode, normalizedCode } from "../../domain/cards/card-code.js";
import { Card, CardStatuses, EntryKinds } from "../../domain/cards/card.js";
import { RequestValidationError } from "../common/errors.js";
import { mapPage, pageOf, type Paged } from "../common/paging.js";
import { checkDateRange, id, object, pagingShape, parse, query, text } from "../common/validation.js";
import { cardWith, found, programmeWith, type AppUnitOfWork, type Tx } from "../repositories.js";
import { cardDto, entryDto, type CardDto, type EntryDto } from "./card-dtos.js";
import type { CardNumbers } from "./card-numbers.js";

const cardQuery = z.object({
  programmeId: query.id(),
  status: query.oneOf(CardStatuses),
  search: query.text(),
  hasBalance: query.boolean(),
  expiresBefore: query.date(),
  ...pagingShape,
});

const ledgerQuery = z
  .object({ kind: query.oneOf(EntryKinds), from: query.date(), to: query.date(), ...pagingShape })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

const reasonRequest = object({ reason: text(Card.ReasonMaxLength) });

/** Tries enough codes that a clash with an existing card can't stop an issue. */
const CodeAttempts = 10;

/** Issuing, finding, blocking and unblocking cards; the money moves in MoneyService. */
export class CardService {
  readonly #uow: AppUnitOfWork;
  readonly #numbers: CardNumbers;

  constructor(uow: AppUnitOfWork, numbers: CardNumbers) {
    this.#uow = uow;
    this.#numbers = numbers;
  }

  list(input: unknown): Paged<CardDto> {
    const filter = parse(cardQuery, input);
    return this.#uow.read((tx) => mapPage(tx.cards.list(filter), (card) => cardDto(tx, card)));
  }

  get(id: number): CardDto {
    return this.#uow.read((tx) => cardDto(tx, cardWith(tx, id)));
  }

  /** The card with a code as a customer would type it; a code with a wrong check digit is refused before any search. */
  lookup(input: unknown): CardDto {
    const typed = parse(z.object({ code: text(40) }), input).code;
    const code = normalizedCode(typed);
    if (code === null) {
      throw RequestValidationError.single("code", "Not a valid card code: 16 digits with a correct check digit.");
    }
    return this.#uow.read((tx) => cardDto(tx, found(tx.cards.byCode(code), "Card", code)));
  }

  /** The card's ledger entries, the latest first. */
  ledger(id: number, input: unknown): Paged<EntryDto> {
    const filter = parse(ledgerQuery, input);
    return this.#uow.read((tx) => {
      const card = cardWith(tx, id);
      const entries = card.entries.filter(({ state }) => {
        const day = state.occurredAt.slice(0, 10);
        return (filter.kind ?? state.kind) === state.kind && day >= (filter.from ?? day) && day <= (filter.to ?? day);
      });
      return pageOf(
        [...entries].reverse().map((entry) => entryDto(card, entry)),
        filter,
      );
    });
  }

  /** Issues a card with a new code; it holds nothing until it is activated. */
  issue(actor: string, input: unknown): Promise<CardDto> {
    const { programmeId } = parse(object({ programmeId: id() }), input);
    return this.#uow.write(actor, (tx) => {
      const card = tx.cards.add(Card.issue(programmeWith(tx, programmeId), this.#freeCode(tx), tx.now));
      tx.save();
      return cardDto(tx, card);
    });
  }

  #freeCode(tx: Tx): string {
    for (let attempt = 0; attempt < CodeAttempts; attempt++) {
      const code = cardCode(this.#numbers.next());
      if (!tx.cards.codeTaken(code)) {
        return code;
      }
    }
    throw new Error(`No free card code in ${CodeAttempts} attempts.`);
  }

  block(actor: string, id: number, input: unknown): Promise<CardDto> {
    const { reason } = parse(reasonRequest, input);
    return this.#change(actor, id, (card) => card.block(reason));
  }

  unblock(actor: string, id: number, input: unknown): Promise<CardDto> {
    const { reason } = parse(reasonRequest, input);
    return this.#change(actor, id, (card) => card.unblock(reason));
  }

  #change(actor: string, id: number, change: (card: Card) => void): Promise<CardDto> {
    return this.#uow.write(actor, (tx) => {
      const card = cardWith(tx, id);
      change(card);
      return cardDto(tx, card);
    });
  }
}
