import { Card, LedgerEntry, type CardStatus, type EntryKind } from "../../domain/cards/card.js";
import type { AggregateRoot } from "../../domain/common/entity.js";
import { MoneyOperation, type OperationKind } from "../../domain/operations/money-operation.js";
import { Programme } from "../../domain/programmes/programme.js";
import type { AggregateMapping, ChildMapping, VersionedTable } from "./change-tracker.js";
import { cards, ledgerEntries, moneyOperations, programmes } from "./schema.js";

function mapping<A extends AggregateRoot & { state: { id: number; version: number } }>(
  entityType: string,
  table: VersionedTable,
  options: { extra?: (aggregate: A) => Record<string, unknown>; children?: readonly ChildMapping<A>[] } = {},
): AggregateMapping<A> {
  return {
    entityType,
    table,
    row: (aggregate) => {
      const { id: _id, version: _version, ...row } = aggregate.state;
      return { ...row, ...options.extra?.(aggregate) };
    },
    children: options.children ?? [],
  };
}

export const programmeMapping = mapping<Programme>("Programme", programmes);
export const operationMapping = mapping<MoneyOperation>("MoneyOperation", moneyOperations);

export const cardMapping = mapping<Card>("Card", cards, {
  extra: (card) => ({ balance: card.balance }),
  children: [
    {
      entityType: "LedgerEntry",
      table: ledgerEntries,
      rows: (card) => card.entries.map((entry) => ({ entity: entry, row: { cardId: card.id, ...entry.state } })),
    },
  ],
});

export function restoreProgramme(row: typeof programmes.$inferSelect): Programme {
  return Programme.restore(row);
}

export function restoreCard(row: typeof cards.$inferSelect, entries: readonly (typeof ledgerEntries.$inferSelect)[]): Card {
  const { balance: _balance, ...state } = row;
  return Card.restore(
    { ...state, status: state.status as CardStatus },
    entries.map(({ id, cardId: _cardId, ...entry }) => new LedgerEntry(id, { ...entry, kind: entry.kind as EntryKind })),
  );
}

export function restoreOperation(row: typeof moneyOperations.$inferSelect): MoneyOperation {
  return MoneyOperation.restore({ ...row, kind: row.kind as OperationKind });
}
