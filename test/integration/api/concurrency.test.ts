import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Ids, startApp, type TestApp } from "../support/harness.js";

describe("requests at the same moment", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const statuses = (responses: { status: number }[]) => responses.map((response) => response.status).sort();

  it("never overdraw a card with two redemptions", async () => {
    const card = await t.api.activated(100);
    const responses = await Promise.all([t.api.redeem(card.id, 70), t.api.redeem(card.id, 70)]);
    expect(statuses(responses)).toEqual([200, 422]);
    expect((await t.api.card(card.id)).balance).toBe(30);
  });

  it("pay as many redemptions as the balance covers", async () => {
    const card = await t.api.activated(100);
    const responses = await Promise.all(Array.from({ length: 5 }, () => t.api.redeem(card.id, 30)));
    expect(statuses(responses)).toEqual([200, 200, 200, 422, 422]);
    expect((await t.api.ledger(card.id)).map((entry) => entry.balanceAfter)).toEqual([10, 40, 70, 100]);
  });

  it("never overdraw a card with a transfer and a redemption", async () => {
    const card = await t.api.activated(100);
    const other = await t.api.activated(10);
    const responses = await Promise.all([t.api.transfer(card.id, other.id, 60), t.api.redeem(card.id, 60)]);
    expect(statuses(responses)).toEqual([200, 422]);
    expect((await t.api.card(card.id)).balance).toBe(40);
  });

  it("move the money once for one key sent twice", async () => {
    const card = await t.api.activated(100);
    const responses = await Promise.all([t.api.redeem(card.id, 40, { key: "sale-1" }), t.api.redeem(card.id, 40, { key: "sale-1" })]);
    expect(statuses(responses)).toEqual([200, 200]);
    expect(responses.map((response) => response.headers["idempotent-replayed"] ?? "first").sort()).toEqual(["first", "true"]);
    expect((await t.api.card(card.id)).balance).toBe(60);
  });

  it("expire a card once from two runs", async () => {
    await t.api.activated(50, Ids.promo);
    t.api.on("2026-04-17");
    const runs = await Promise.all([t.client.post("/api/expiry-runs"), t.client.post("/api/expiry-runs")]);
    expect(runs.map((run) => run.body.expired.length).sort()).toEqual([0, 1]);
    expect(t.events.received("CardExpired")).toHaveLength(1);
  });
});
