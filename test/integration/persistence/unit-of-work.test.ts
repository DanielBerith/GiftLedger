import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { cardWith, programmeWith, type Repositories } from "../../../src/application/repositories.js";
import { cardCode } from "../../../src/domain/cards/card-code.js";
import { Card } from "../../../src/domain/cards/card.js";
import { MoneyOperation } from "../../../src/domain/operations/money-operation.js";
import { Programme } from "../../../src/domain/programmes/programme.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { GiftTerms } from "../../unit/support/test-data.js";
import { EventRecorder } from "../support/client.js";
import { StartTime } from "../support/harness.js";

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;
  let operations = 0;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("CardRedeemed", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => {
      const programme = tx.programmes.add(Programme.create("GIFT", GiftTerms));
      tx.save();
      const card = tx.cards.add(Card.issue(programme, cardCode("100000000000001"), tx.now));
      tx.save();
      card.activate(programme, 100, operation(tx.now));
    });
  });

  afterEach(() => {
    database.close();
  });

  function operation(now: Date) {
    operations++;
    return { key: `op-${operations}`, reference: null, now };
  }

  const stored = () =>
    database.db.get<{ balance: number; sum: number; entries: number }>(
      sql`select c.balance as balance, (select sum(amount) from ledger_entries where card_id = c.id) as sum, (select count(*) from ledger_entries where card_id = c.id) as entries from cards c where c.id = 1`,
    );

  it("keeps the stored balance the sum of the stored entries", async () => {
    await uow.write("user1", (tx) => {
      const card = cardWith(tx, 1);
      const programme = programmeWith(tx, 1);
      card.redeem(programme, 30.25, operation(tx.now));
      card.topUp(programme, 10, operation(tx.now));
    });
    expect(stored()).toEqual({ balance: 79.75, sum: 79.75, entries: 3 });
  });

  it("refuses to save a card someone else changed after it was read, so no redemption pays from an old balance", async () => {
    const work = uow.write("user1", (tx) => {
      const card = cardWith(tx, 1);
      database.db.run(sql`update cards set version = version + 1 where id = 1`);
      card.redeem(programmeWith(tx, 1), 80, operation(tx.now));
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(stored()).toEqual({ balance: 100, sum: 100, entries: 1 });
    expect(recorder.events).toEqual([]);
  });

  it("undoes everything when the work fails", async () => {
    const work = uow.write("user1", (tx) => {
      cardWith(tx, 1).redeem(programmeWith(tx, 1), 50, operation(tx.now));
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect(stored()).toEqual({ balance: 100, sum: 100, entries: 1 });
    expect(recorder.events).toEqual([]);
  });

  it("keeps one operation per key at the database too", async () => {
    const record = () =>
      uow.write("user1", (tx) => void tx.operations.add(MoneyOperation.record("sale-1", "Redemption", "{}", { ok: true }, tx.now)));
    await record();
    await expect(record()).rejects.toThrow("A record with the same key already exists.");
    expect(uow.read((tx) => tx.operations.find("sale-1")?.replay("Redemption", "{}"))).toEqual({ ok: true });
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => {
      expect(tx.cards.get(1)).toBe(tx.cards.byCode(cardCode("100000000000001")));
      expect(tx.cards.get(1)).toBe(tx.cards.list({}).items[0]);
    });
  });
});
