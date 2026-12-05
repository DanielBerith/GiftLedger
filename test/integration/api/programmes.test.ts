import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { Ids, startApp, type TestApp } from "../support/harness.js";

describe("programmes", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const terms = { name: "Corporate card", expiryMonths: 24, minLoad: 50, maxLoad: 2000, maxBalance: 5000, lowBalanceAt: 100 };

  it("are created active, with an upper-case code", async () => {
    const response = await t.client.post("/api/programmes", { code: "corp", ...terms });
    const programme = created(response);
    expect(programme).toEqual({ id: 3, code: "CORP", ...terms, isActive: true });
    expect(response.location).toBe("/api/programmes/3");
    expect(await t.client.getOk("/api/programmes/3")).toEqual(programme);
  });

  it("each have their own code", async () => {
    expect(problem(await t.client.post("/api/programmes", { code: "gift", ...terms }), 409).detail).toBe(
      "Programme code GIFT is already in use.",
    );
  });

  it("need every term", async () => {
    const body = problem(await t.client.post("/api/programmes", {}), 400);
    for (const field of ["code", "name", "expiryMonths", "minLoad", "maxLoad", "maxBalance", "lowBalanceAt"]) {
      expect(fieldErrors(body, field), field).toEqual(["Required."]);
    }
  });

  it.each([
    ["expiryMonths", 0, "Must be between 1 and 120."],
    ["expiryMonths", 1.5, "Must be a whole number."],
    ["minLoad", 0, "Must be greater than 0."],
    ["maxLoad", 10.005, "Can have at most 2 decimals."],
    ["maxBalance", "lots", "Must be a number."],
    ["lowBalanceAt", -1, "Must be at least 0."],
    ["code", "GIFT CARD", "Can only contain letters, digits and dashes."],
  ])("check %s %j", async (field, value, message) => {
    const body = problem(await t.client.post("/api/programmes", { code: "CORP", ...terms, [field]: value }), 400);
    expect(fieldErrors(body, field)).toEqual([message]);
  });

  it("keep their limits in order", async () => {
    const body = problem(await t.client.post("/api/programmes", { code: "CORP", ...terms, maxLoad: 6000 }), 422);
    expect(body).toMatchObject({ code: "invalid_limits" });
    expect(problem(await t.client.post("/api/programmes", { code: "CORP", ...terms, lowBalanceAt: 5000 }), 422).code).toBe(
      "invalid_limits",
    );
  });

  it("are listed by code, found by text and by whether they are active", async () => {
    await t.client.post("/api/programmes", { code: "CORP", ...terms });
    ok(await t.client.post(`/api/programmes/${Ids.promo}/deactivate`));
    expect(await t.api.ids("/api/programmes")).toEqual([3, 1, 2]);
    expect(await t.api.ids("/api/programmes?search=promotional")).toEqual([2]);
    expect(await t.api.ids("/api/programmes?isActive=true")).toEqual([3, 1]);
    expect(await t.client.getOk("/api/programmes?pageSize=2&page=2")).toMatchObject({ items: [{ code: "PROMO" }], totalCount: 3, page: 2 });
  });

  it("change their terms for the next operation, keeping the expiry dates already set", async () => {
    const card = await t.api.activated(100);
    const changed = ok(
      await t.client.put(`/api/programmes/${Ids.gift}`, {
        name: "Gift card 2026",
        expiryMonths: 6,
        minLoad: 20,
        maxLoad: 200,
        maxBalance: 300,
        lowBalanceAt: 0,
      }),
    );
    expect(changed).toMatchObject({ code: "GIFT", name: "Gift card 2026", maxBalance: 300 });
    expect(problem(await t.api.topUp(card.id, 250), 422)).toMatchObject({ code: "invalid_load", minLoad: 20, maxLoad: 200 });
    expect(problem(await t.api.topUp(card.id, 200.01), 422).code).toBe("invalid_load");
    ok(await t.api.topUp(card.id, 200));
    expect(problem(await t.api.topUp(card.id, 20), 422)).toMatchObject({ code: "balance_limit", room: 0 });
    expect((await t.api.card(card.id)).expiresOn).toBe("2027-03-16");
    const next = await t.api.activated(50);
    expect(next.expiresOn).toBe("2026-09-16");
  });

  it("switched off take no new cards and no new money, but their cards can still be spent", async () => {
    const card = await t.api.activated(100);
    const waiting = await t.api.issue();
    expect(ok(await t.client.post(`/api/programmes/${Ids.gift}/deactivate`)).isActive).toBe(false);
    expect(problem(await t.client.post("/api/cards", { programmeId: Ids.gift }), 422)).toMatchObject({
      code: "programme_inactive",
      detail: "Programme GIFT is inactive.",
    });
    expect(problem(await t.api.activate(waiting.id, 50), 422).code).toBe("programme_inactive");
    expect(problem(await t.api.topUp(card.id, 50), 422).code).toBe("programme_inactive");
    expect(ok(await t.api.redeem(card.id, 30)).card.balance).toBe(70);
    const promo = await t.api.activated(50, Ids.promo);
    expect(problem(await t.api.transfer(promo.id, card.id, 10), 422).code).toBe("programme_inactive");
    expect(ok(await t.api.transfer(card.id, promo.id, 10)).from.card.balance).toBe(60);
    expect(problem(await t.client.post(`/api/programmes/${Ids.gift}/deactivate`), 422).code).toBe("programme_already_inactive");
    ok(await t.client.post(`/api/programmes/${Ids.gift}/activate`));
    ok(await t.api.activate(waiting.id, 50));
  });
});
