import { dateOf, type DateOnly } from "../../domain/common/dates.js";
import type { AppUnitOfWork } from "../repositories.js";

export interface ExpiredCard {
  cardId: number;
  code: string;
  expiresOn: DateOnly;
  writtenOff: number;
}

export interface ExpiryRun {
  checkedOn: DateOnly;
  expired: ExpiredCard[];
}

export class ExpiryService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  /** Expires every active or blocked card whose last day has passed, writing off its balance. */
  run(actor: string): Promise<ExpiryRun> {
    return this.#uow.write(actor, (tx) => {
      const expired: ExpiredCard[] = [];
      for (const card of tx.cards.pastExpiry(dateOf(tx.now))) {
        const expiry = card.expire(tx.now);
        if (expiry) {
          expired.push({ cardId: card.id, code: card.code, ...expiry });
        }
      }
      return { checkedOn: dateOf(tx.now), expired };
    });
  }
}
