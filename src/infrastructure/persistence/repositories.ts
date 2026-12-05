import { and, asc, eq, gt, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type {
  CardFilter,
  CardRepository,
  OperationRepository,
  ProgrammeFilter,
  ProgrammeRepository,
  ReportPeriod,
  Repositories,
} from "../../application/repositories.js";
import type { Card, EntryKind } from "../../domain/cards/card.js";
import { addDays } from "../../domain/common/dates.js";
import { round } from "../../domain/common/numbers.js";
import type { MoneyOperation } from "../../domain/operations/money-operation.js";
import type { Programme } from "../../domain/programmes/programme.js";
import type { CardCount, EntryTotal } from "../../domain/reports/summary.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import { cardMapping, operationMapping, programmeMapping, restoreCard, restoreOperation, restoreProgramme } from "./mappings.js";
import { allOf, contains, countRows, groupBy, Repository } from "./repository.js";
import { cards, ledgerEntries, moneyOperations, programmes } from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

export class SqliteProgrammeRepository extends Repository<Programme> implements ProgrammeRepository {
  protected readonly mapping = programmeMapping;

  get(id: number): Programme | undefined {
    return this.#find(eq(programmes.id, id))[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, programmes, eq(programmes.code, code)) > 0;
  }

  list(filter: ProgrammeFilter): Paged<Programme> {
    const p = programmes;
    const condition = allOf([
      filter.search ? or(contains(p.code, filter.search), contains(p.name, filter.search)) : undefined,
      filter.isActive === undefined ? undefined : eq(p.isActive, filter.isActive),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(p).where(condition).orderBy(asc(p.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, p, condition));
  }

  all(): Programme[] {
    return this.#find(undefined);
  }

  #find(condition: SQL | undefined): Programme[] {
    return this.#restore(this.db.select().from(programmes).where(condition).orderBy(asc(programmes.id)).all());
  }

  #restore(rows: readonly (typeof programmes.$inferSelect)[]): Programme[] {
    return rows.map((row) => this.loaded(row.id, () => restoreProgramme(row)));
  }
}

/** ISO times sort as text, so a day starts at its midnight in UTC. */
const startOf = (day: string) => `${day}T00:00:00.000Z`;

export class SqliteCardRepository extends Repository<Card> implements CardRepository {
  protected readonly mapping = cardMapping;

  get(id: number): Card | undefined {
    return this.#find(eq(cards.id, id))[0];
  }

  byCode(code: string): Card | undefined {
    return this.#find(eq(cards.code, code))[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, cards, eq(cards.code, code)) > 0;
  }

  pastExpiry(today: string): Card[] {
    return this.#find(and(inArray(cards.status, ["Active", "Blocked"]), lt(cards.expiresOn, today)));
  }

  list(filter: CardFilter): Paged<Card> {
    const c = cards;
    const digits = filter.search?.replace(/[\s-]/g, "");
    const condition = allOf([
      filter.programmeId === undefined ? undefined : eq(c.programmeId, filter.programmeId),
      filter.status === undefined ? undefined : eq(c.status, filter.status),
      digits ? contains(c.code, digits) : undefined,
      filter.hasBalance === undefined ? undefined : filter.hasBalance ? gt(c.balance, 0) : eq(c.balance, 0),
      filter.expiresBefore === undefined ? undefined : lt(c.expiresOn, filter.expiresBefore),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(c).where(condition).orderBy(asc(c.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, c, condition));
  }

  entryTotals(period: ReportPeriod): EntryTotal[] {
    const e = ledgerEntries;
    const beforePeriod = sql<number>`${e.occurredAt} < ${period.from === null ? "" : startOf(period.from)}`;
    const rows = this.db
      .select({ programmeId: cards.programmeId, kind: e.kind, beforePeriod, amount: sql<number>`sum(${e.amount})` })
      .from(e)
      .innerJoin(cards, eq(e.cardId, cards.id))
      .where(and(lt(e.occurredAt, startOf(addDays(period.to, 1))), this.#ofProgramme(period)))
      .groupBy(cards.programmeId, e.kind, beforePeriod)
      .all();
    return rows.map((row) => ({ ...row, kind: row.kind as EntryKind, beforePeriod: Boolean(row.beforePeriod), amount: round(row.amount) }));
  }

  cardCounts(period: ReportPeriod): CardCount[] {
    const c = cards;
    const from = period.from === null ? "" : startOf(period.from);
    const end = startOf(addDays(period.to, 1));
    const within = (column: typeof c.issuedAt | typeof c.activatedAt) =>
      sql<number>`sum(case when ${column} >= ${from} and ${column} < ${end} then 1 else 0 end)`;
    return this.db
      .select({ programmeId: c.programmeId, issued: within(c.issuedAt), activated: within(c.activatedAt) })
      .from(c)
      .where(this.#ofProgramme(period))
      .groupBy(c.programmeId)
      .all();
  }

  #ofProgramme(period: ReportPeriod): SQL | undefined {
    return period.programmeId === undefined ? undefined : eq(cards.programmeId, period.programmeId);
  }

  #find(condition: SQL | undefined): Card[] {
    return this.#restore(this.db.select().from(cards).where(condition).orderBy(asc(cards.id)).all());
  }

  #restore(rows: readonly (typeof cards.$inferSelect)[]): Card[] {
    const e = ledgerEntries;
    const entries = groupBy(
      this.db
        .select()
        .from(e)
        .where(
          inArray(
            e.cardId,
            rows.map((row) => row.id),
          ),
        )
        .orderBy(asc(e.id))
        .all(),
      (row) => row.cardId,
    );
    return rows.map((row) => this.loaded(row.id, () => restoreCard(row, entries.get(row.id) ?? [])));
  }
}

export class SqliteOperationRepository extends Repository<MoneyOperation> implements OperationRepository {
  protected readonly mapping = operationMapping;

  find(key: string): MoneyOperation | undefined {
    const rows = this.db.select().from(moneyOperations).where(eq(moneyOperations.key, key)).all();
    return rows.map((row) => this.loaded(row.id, () => restoreOperation(row)))[0];
  }
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    programmes: new SqliteProgrammeRepository(context),
    cards: new SqliteCardRepository(context),
    operations: new SqliteOperationRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}
