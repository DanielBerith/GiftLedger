import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CardNumbers } from "../../../src/application/cards/card-numbers.js";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { codeOf, Ids, StartTime, startApp, type TestApp } from "../support/harness.js";

describe("cards", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are issued inactive with a code that ends in a check digit", async () => {
    const response = await t.client.post("/api/cards", { programmeId: Ids.gift });
    expect(created(response)).toEqual({
      id: 1,
      programmeId: 1,
      programmeCode: "GIFT",
      code: "1000000000000016",
      status: "Inactive",
      issuedAt: StartTime.toISOString(),
      activatedAt: null,
      expiresOn: null,
      statusReason: null,
      expiredOn: null,
      balance: 0,
    });
    expect(response.location).toBe("/api/cards/1");
    expect(codeOf(1)).toBe("1000000000000016");
  });

  it("are issued on a programme that exists", async () => {
    expect(problem(await t.client.post("/api/cards", { programmeId: 9 }), 404).detail).toBe("Programme 9 was not found.");
    expect(fieldErrors(problem(await t.client.post("/api/cards", { programmeId: "GIFT" }), 400), "programmeId")).not.toEqual([]);
  });

  it("are found by their code as a customer types it", async () => {
    await t.api.issue();
    const second = await t.api.issue();
    const spaced = second.code.replace(/(\d{4})(?=\d)/g, "$1 ");
    expect((await t.client.getOk(`/api/cards/lookup?code=${encodeURIComponent(spaced)}`)).id).toBe(2);
    expect((await t.client.getOk(`/api/cards/lookup?code=${second.code.replace(/(\d{4})(?=\d)/g, "$1-")}`)).id).toBe(2);
  });

  it("are not searched for with a code whose check digit is wrong", async () => {
    const card = await t.api.issue();
    const wrong = `${card.code.slice(0, 15)}${(Number(card.code[15]) + 1) % 10}`;
    expect(fieldErrors(problem(await t.client.get(`/api/cards/lookup?code=${wrong}`), 400), "code")).toEqual([
      "Not a valid card code: 16 digits with a correct check digit.",
    ]);
    expect(fieldErrors(problem(await t.client.get("/api/cards/lookup"), 400), "code")).toEqual(["Required."]);
    expect(problem(await t.client.get(`/api/cards/lookup?code=${codeOf(9)}`), 404).detail).toBe(`Card ${codeOf(9)} was not found.`);
  });

  it("get a new code when the one drawn is taken", async () => {
    const serials = ["100000000000001", "100000000000001", "100000000000001", "100000000000002"];
    const repeating: CardNumbers = { next: () => serials.shift() ?? "999999999999999" };
    const other = await startApp({ cardNumbers: repeating });
    try {
      expect((await other.api.issue()).code).toBe(codeOf(1));
      expect((await other.api.issue()).code).toBe(codeOf(2));
    } finally {
      await other.close();
    }
  });

  it("are not issued when no free code turns up", async () => {
    const other = await startApp({ cardNumbers: { next: () => "100000000000001" } });
    try {
      await other.api.issue();
      expect(problem(await other.client.post("/api/cards", { programmeId: Ids.gift }), 500).title).toBe("An unexpected error occurred.");
      expect(await other.api.ids("/api/cards")).toEqual([1]);
    } finally {
      await other.close();
    }
  });

  it("are listed by programme, status, part of the code, balance and expiry", async () => {
    const gift = await t.api.activated(100);
    const spent = await t.api.activated(50);
    ok(await t.api.redeem(spent.id, 50));
    await t.api.issue();
    const promo = await t.api.activated(20, Ids.promo);
    ok(await t.api.block(gift.id));
    expect(await t.api.ids("/api/cards")).toEqual([1, 2, 3, 4]);
    expect(await t.api.ids(`/api/cards?programmeId=${Ids.promo}`)).toEqual([promo.id]);
    expect(await t.api.ids("/api/cards?status=blocked")).toEqual([gift.id]);
    expect(await t.api.ids("/api/cards?hasBalance=true")).toEqual([1, 4]);
    expect(await t.api.ids("/api/cards?hasBalance=false")).toEqual([2, 3]);
    expect(await t.api.ids("/api/cards?expiresBefore=2026-05-01")).toEqual([4]);
    expect(
      await t.api.ids(
        `/api/cards?search=${encodeURIComponent(
          codeOf(3)
            .slice(8, 16)
            .replace(/(\d{4})/, "$1 "),
        )}`,
      ),
    ).toEqual([3]);
    expect(await t.client.getOk("/api/cards?pageSize=3&page=2")).toMatchObject({ items: [{ id: 4 }], totalCount: 4, totalPages: 2 });
  });

  it("show their ledger, the latest entry first, by kind and day", async () => {
    const card = await t.api.activated(100);
    t.api.on("2026-03-20");
    ok(await t.api.topUp(card.id, 50, { reference: "SALE-2" }));
    t.api.on("2026-04-02");
    const redemption = await t.api.redemption(card.id, 30);
    ok(await t.api.refund(card.id, redemption, 10));
    const entries = await t.api.ledger(card.id);
    expect(entries.map((entry) => [entry.kind, entry.amount, entry.balanceAfter])).toEqual([
      ["Refund", 10, 130],
      ["Redemption", -30, 120],
      ["TopUp", 50, 150],
      ["Activation", 100, 100],
    ]);
    expect(entries[2]).toMatchObject({
      cardId: card.id,
      reference: "SALE-2",
      occurredAt: "2026-03-20T09:00:00.000Z",
      operationKey: "key-2",
    });
    expect(entries[0]).toMatchObject({ refundOf: redemption });
    expect((await t.api.ledger(card.id, "?kind=redemption")).map((entry) => entry.id)).toEqual([redemption]);
    expect((await t.api.ledger(card.id, "?from=2026-03-17&to=2026-03-31")).map((entry) => entry.kind)).toEqual(["TopUp"]);
    expect((await t.api.ledger(card.id, "?from=2026-04-02")).map((entry) => entry.kind)).toEqual(["Refund", "Redemption"]);
    expect(await t.client.getOk(`/api/cards/${card.id}/ledger?pageSize=1&page=4`)).toMatchObject({
      items: [{ kind: "Activation" }],
      totalCount: 4,
    });
    expect(fieldErrors(problem(await t.client.get(`/api/cards/${card.id}/ledger?from=2026-04-02&to=2026-04-01`), 400), "to")).toEqual([
      "Must be on or after from.",
    ]);
  });

  it("are blocked and unblocked with a reason", async () => {
    const card = await t.api.activated(100);
    expect(ok(await t.api.block(card.id, "Reported stolen"))).toMatchObject({
      status: "Blocked",
      statusReason: "Reported stolen",
      balance: 100,
    });
    expect(problem(await t.api.redeem(card.id, 10), 422)).toMatchObject({
      code: "card_blocked",
      detail: `Card ${card.code} is blocked: Reported stolen.`,
    });
    expect(problem(await t.api.block(card.id), 409).code).toBe("invalid_status_transition");
    expect(ok(await t.client.post(`/api/cards/${card.id}/unblock`, { reason: "Found by the holder" }))).toMatchObject({
      status: "Active",
      statusReason: "Found by the holder",
    });
    expect(problem(await t.client.post(`/api/cards/${card.id}/unblock`, { reason: "Again" }), 422)).toMatchObject({ code: "not_blocked" });
    ok(await t.api.redeem(card.id, 10));
  });

  it("need a reason to be blocked, and an active card", async () => {
    const card = await t.api.activated(100);
    expect(fieldErrors(problem(await t.client.post(`/api/cards/${card.id}/block`, {}), 400), "reason")).toEqual(["Required."]);
    expect(fieldErrors(problem(await t.api.block(card.id, "x".repeat(201)), 400), "reason")).toEqual(["Must be at most 200 characters."]);
    const waiting = await t.api.issue();
    expect(problem(await t.api.block(waiting.id), 409).detail).toBe("Card cannot move from Inactive to Blocked.");
  });
});
