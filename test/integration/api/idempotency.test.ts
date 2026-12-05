import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("idempotency keys", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const replayed = (response: { headers: Record<string, unknown> }) => response.headers["idempotent-replayed"];

  it("are needed on every money operation", async () => {
    const card = await t.api.activated(100);
    for (const url of [
      `/api/cards/${card.id}/activate`,
      `/api/cards/${card.id}/top-ups`,
      `/api/cards/${card.id}/redemptions`,
      `/api/cards/${card.id}/refunds`,
      "/api/transfers",
    ]) {
      const body = problem(await t.client.post(url, { amount: 10, redemptionId: 1, fromCardId: 1, toCardId: 2 }), 400);
      expect(fieldErrors(body, "Idempotency-Key"), url).toEqual(["Required."]);
    }
  });

  it.each([
    ["has spaces", "Can only contain letters, digits, dots, colons, dashes and underscores."],
    ["k".repeat(101), "Must be at most 100 characters."],
  ])("are refused when %j", async (key, message) => {
    const card = await t.api.activated(100);
    expect(fieldErrors(problem(await t.api.redeem(card.id, 10, { key }), 400), "Idempotency-Key")).toEqual([message]);
  });

  it("give the first answer again for the same request, and move the money once", async () => {
    const card = await t.api.activated(100);
    const first = await t.api.redeem(card.id, 40, { key: "till-7:0001", reference: "TILL-7" });
    const again = await t.api.redeem(card.id, 40, { key: "till-7:0001", reference: "TILL-7" });
    expect([first.status, again.status]).toEqual([200, 200]);
    expect([replayed(first), replayed(again)]).toEqual([undefined, "true"]);
    expect(again.body).toEqual(first.body);
    expect((await t.api.card(card.id)).balance).toBe(60);
    expect(await t.api.ledger(card.id, "?kind=Redemption")).toHaveLength(1);
    expect(t.events.received("CardRedeemed")).toHaveLength(1);
  });

  it("answer as before even when the card has changed since", async () => {
    const card = await t.api.activated(100);
    const first = ok(await t.api.redeem(card.id, 40, { key: "sale-9" }));
    ok(await t.api.block(card.id));
    const again = ok(await t.api.redeem(card.id, 40, { key: "sale-9" }));
    expect(again).toEqual(first);
    expect(again.card).toMatchObject({ status: "Active", balance: 60 });
  });

  it("are refused for another request", async () => {
    const card = await t.api.activated(100);
    const other = await t.api.activated(100);
    ok(await t.api.redeem(card.id, 40, { key: "sale-9" }));
    const changedAmount = problem(await t.api.redeem(card.id, 41, { key: "sale-9" }), 422);
    expect(changedAmount).toMatchObject({
      code: "idempotency_key_reused",
      detail: "Idempotency key sale-9 was used for another request.",
      kind: "Redemption",
    });
    expect(problem(await t.api.redeem(other.id, 40, { key: "sale-9" }), 422).code).toBe("idempotency_key_reused");
    expect(problem(await t.api.topUp(card.id, 40, { key: "sale-9" }), 422).code).toBe("idempotency_key_reused");
    expect(problem(await t.api.transfer(card.id, other.id, 40, { key: "sale-9" }), 422).code).toBe("idempotency_key_reused");
    expect((await t.api.card(card.id)).balance).toBe(60);
  });

  it("are kept only by operations that worked, so a failed one can be sent again", async () => {
    const card = await t.api.activated(100);
    expect(problem(await t.api.redeem(card.id, 150, { key: "sale-10" }), 422).code).toBe("insufficient_balance");
    ok(await t.api.topUp(card.id, 50));
    const retried = await t.api.redeem(card.id, 150, { key: "sale-10" });
    expect([retried.status, replayed(retried), retried.body.card.balance]).toEqual([200, undefined, 0]);
  });

  it("cover a transfer as one operation", async () => {
    const from = await t.api.activated(100);
    const to = await t.api.activated(10);
    const first = ok(await t.api.transfer(from.id, to.id, 30, { key: "move-1" }));
    const again = await t.api.transfer(from.id, to.id, 30, { key: "move-1" });
    expect([again.body, replayed(again)]).toEqual([first, "true"]);
    expect([(await t.api.card(from.id)).balance, (await t.api.card(to.id)).balance]).toEqual([70, 40]);
  });

  it("cover an activation, so a card is not loaded twice", async () => {
    const card = await t.api.issue();
    ok(await t.api.activate(card.id, 50, { key: "sale-1" }));
    expect(replayed(await t.api.activate(card.id, 50, { key: "sale-1" }))).toBe("true");
    expect(problem(await t.api.activate(card.id, 50, { key: "sale-2" }), 409).code).toBe("invalid_status_transition");
  });
});
