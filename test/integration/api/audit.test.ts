import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ok } from "../support/client.js";
import { Ids, startApp, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const trail = async (query: string) =>
    (await t.client.getOk(`/api/audit?${query}`)).items.map((entry: any) => [entry.action, entry.summary, entry.actor]);

  it("records every change of a card with who made it", async () => {
    const card = await t.api.issue();
    ok(await t.api.activate(card.id, 100));
    ok(await t.api.redeem(card.id, 30));
    ok(await t.api.block(card.id));
    ok(await t.client.as("user3").post(`/api/cards/${card.id}/unblock`, { reason: "Found" }));
    expect(await trail(`entityType=Card&entityId=${card.id}`)).toEqual([
      ["Updated", "Status changed from Blocked to Active", "user3"],
      ["Updated", "Status changed from Active to Blocked", "user1"],
      ["Updated", "Changed balance", "user1"],
      ["Updated", "Status changed from Inactive to Active", "user1"],
      ["Created", "Card created", "user1"],
    ]);
  });

  it("records each ledger entry and each money operation", async () => {
    const card = await t.api.activated(100);
    ok(await t.client.as("till-01").post(`/api/cards/${card.id}/redemptions`, { amount: 30 }, { "idempotency-key": "till-01-1" }));
    const entries = (await t.client.getOk("/api/audit?entityType=LedgerEntry")).items;
    expect(entries.map((entry: any) => [entry.action, entry.changes.kind, entry.actor])).toEqual([
      ["Created", "Redemption", "till-01"],
      ["Created", "Activation", "user1"],
    ]);
    const operation = (await t.client.getOk("/api/audit?entityType=MoneyOperation&actor=till-01")).items;
    expect(operation).toMatchObject([{ action: "Created", changes: { key: "till-01-1", kind: "Redemption" } }]);
  });

  it("records a programme switched off and the expiry run", async () => {
    await t.api.activated(10, Ids.promo);
    ok(await t.client.post(`/api/programmes/${Ids.promo}/deactivate`));
    t.api.on("2026-04-17");
    ok(await t.client.as("system").post("/api/expiry-runs"));
    expect((await trail(`entityType=Programme&entityId=${Ids.promo}`))[0]).toEqual(["Updated", "Programme deactivated", "user1"]);
    expect((await trail("entityType=Card&actor=system"))[0]).toEqual(["Updated", "Status changed from Active to Expired", "system"]);
  });
});
