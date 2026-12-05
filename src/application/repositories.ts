import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { Card, CardStatus } from "../domain/cards/card.js";
import type { MoneyOperation } from "../domain/operations/money-operation.js";
import type { Programme } from "../domain/programmes/programme.js";
import type { CardCount, EntryTotal } from "../domain/reports/summary.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { Transaction, UnitOfWork } from "./common/ports.js";

export interface ProgrammeFilter extends PageRequest {
  search?: string | undefined;
  isActive?: boolean | undefined;
}

export interface ProgrammeRepository {
  get(id: number): Programme | undefined;
  codeTaken(code: string): boolean;
  list(filter: ProgrammeFilter): Paged<Programme>;
  all(): Programme[];
  add(programme: Programme): Programme;
}

export interface CardFilter extends PageRequest {
  programmeId?: number | undefined;
  status?: CardStatus | undefined;
  search?: string | undefined;
  hasBalance?: boolean | undefined;
  expiresBefore?: DateOnly | undefined;
}

/** A period of the summary report: up to the end of <to>, with what came before <from> as the opening balance. */
export interface ReportPeriod {
  from: DateOnly | null;
  to: DateOnly;
  programmeId?: number | undefined;
}

export interface CardRepository {
  get(id: number): Card | undefined;
  byCode(code: string): Card | undefined;
  codeTaken(code: string): boolean;
  /** Active and blocked cards whose last day is before <today>. */
  pastExpiry(today: DateOnly): Card[];
  list(filter: CardFilter): Paged<Card>;
  entryTotals(period: ReportPeriod): EntryTotal[];
  cardCounts(period: ReportPeriod): CardCount[];
  add(card: Card): Card;
}

export interface OperationRepository {
  find(key: string): MoneyOperation | undefined;
  add(operation: MoneyOperation): MoneyOperation;
}

export interface Repositories extends AuditRepositories {
  programmes: ProgrammeRepository;
  cards: CardRepository;
  operations: OperationRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;
export type Tx = Transaction<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}

export function programmeWith(tx: Tx, id: number): Programme {
  return found(tx.programmes.get(id), "Programme", id);
}

export function cardWith(tx: Tx, id: number): Card {
  return found(tx.cards.get(id), "Card", id);
}
