import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

export const programmes = sqliteTable(
  "programmes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    expiryMonths: integer("expiry_months").notNull(),
    minLoad: real("min_load").notNull(),
    maxLoad: real("max_load").notNull(),
    maxBalance: real("max_balance").notNull(),
    lowBalanceAt: real("low_balance_at").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
  },
  (t) => [uniqueIndex("ux_programmes_code").on(t.code)],
);

export const cards = sqliteTable(
  "cards",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    programmeId: integer("programme_id")
      .notNull()
      .references(() => programmes.id),
    code: text("code").notNull(),
    status: text("status").notNull(),
    issuedAt: text("issued_at").notNull(),
    activatedAt: text("activated_at"),
    expiresOn: text("expires_on"),
    statusReason: text("status_reason"),
    expiredOn: text("expired_on"),
    /** The sum of the card's ledger entries, kept with every save so cards can be found by balance. */
    balance: real("balance").notNull(),
  },
  (t) => [
    uniqueIndex("ux_cards_code").on(t.code),
    index("ix_cards_programme").on(t.programmeId, t.status),
    index("ix_cards_expiry").on(t.status, t.expiresOn),
  ],
);

export const ledgerEntries = sqliteTable(
  "ledger_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    cardId: integer("card_id")
      .notNull()
      .references(() => cards.id),
    kind: text("kind").notNull(),
    amount: real("amount").notNull(),
    balanceAfter: real("balance_after").notNull(),
    occurredAt: text("occurred_at").notNull(),
    operationKey: text("operation_key"),
    reference: text("reference"),
    counterpartCardId: integer("counterpart_card_id").references(() => cards.id),
    refundOf: integer("refund_of"),
  },
  (t) => [index("ix_ledger_entries_card").on(t.cardId, t.id), index("ix_ledger_entries_occurred_at").on(t.occurredAt)],
);

export const moneyOperations = sqliteTable(
  "money_operations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    fingerprint: text("fingerprint").notNull(),
    response: text("response", { mode: "json" }).notNull(),
    recordedAt: text("recorded_at").notNull(),
  },
  (t) => [uniqueIndex("ux_money_operations_key").on(t.key)],
);
