import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ok, problem } from "../support/client.js";
import { Ids, startApp, type TestApp } from "../support/harness.js";

describe("the expiry run", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("leaves a card alone up to its last day", async () => {
    await t.api.activated(100, Ids.promo);
    t.api.on("2026-04-16", 23);
    expect(await t.api.expiryRun()).toEqual({ checkedOn: "2026-04-16", expired: [] });
  });

  it("expires a card the day after its last day, writing off what is left", async () => {
    const card = await t.api.activated(100, Ids.promo);
    ok(await t.api.redeem(card.id, 30));
    t.api.on("2026-04-17", 0);
    expect(await t.api.expiryRun()).toEqual({
      checkedOn: "2026-04-17",
      expired: [{ cardId: card.id, code: card.code, expiresOn: "2026-04-16", writtenOff: 70 }],
    });
    expect(await t.api.card(card.id)).toMatchObject({ status: "Expired", expiredOn: "2026-04-17", balance: 0 });
    expect((await t.api.ledger(card.id))[0]).toMatchObject({ kind: "Expiry", amount: -70, balanceAfter: 0, operationKey: null });
    expect(t.events.received("CardExpired")).toEqual([
      { type: "CardExpired", occurredAt: new Date("2026-04-17T00:00:00Z"), cardId: card.id, expiresOn: "2026-04-16", writtenOff: 70 },
    ]);
    expect((await t.api.expiryRun()).expired).toEqual([]);
  });

  it("expires an empty card without an entry, and a blocked card with its balance", async () => {
    const spent = await t.api.activated(50, Ids.promo);
    ok(await t.api.redeem(spent.id, 50));
    const blocked = await t.api.activated(40, Ids.promo);
    ok(await t.api.block(blocked.id));
    const waiting = await t.api.issue(Ids.promo);
    const lasting = await t.api.activated(100);
    t.api.on("2026-05-01");
    const run = await t.api.expiryRun();
    expect(run.expired.map((one: any) => [one.cardId, one.writtenOff])).toEqual([
      [spent.id, 0],
      [blocked.id, 40],
    ]);
    expect((await t.api.ledger(spent.id)).map((entry) => entry.kind)).toEqual(["Redemption", "Activation"]);
    expect((await t.api.card(blocked.id)).statusReason).toBe("Reported lost");
    expect([(await t.api.card(waiting.id)).status, (await t.api.card(lasting.id)).status]).toEqual(["Inactive", "Active"]);
  });

  it("leaves an expired card closed for good", async () => {
    const card = await t.api.activated(100, Ids.promo);
    const other = await t.api.activated(10, Ids.promo);
    t.api.on("2026-04-17");
    await t.api.expiryRun();
    expect(problem(await t.api.block(card.id), 409).detail).toBe("Card cannot move from Expired to Blocked.");
    expect(problem(await t.client.post(`/api/cards/${card.id}/unblock`, { reason: "Found" }), 422).code).toBe("not_blocked");
    expect(problem(await t.api.topUp(card.id, 10), 422).code).toBe("card_expired");
    expect(problem(await t.api.transfer(other.id, card.id, 5), 422).code).toBe("card_expired");
  });
});
