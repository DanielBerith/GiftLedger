import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each(["/api/programmes/99", "/api/cards/99", "/api/cards/99/ledger", "/api/cards/abc"])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/vouchers"), 404).detail).toBe("No endpoint answers GET /api/vouchers.");
  });

  it.each([
    ["/api/cards", '{"programmeId":'],
    ["/api/programmes", "[1,2]"],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/cards", "programmeId=1", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/cards?status=Lost", "status"],
    ["/api/cards?hasBalance=maybe", "hasBalance"],
    ["/api/cards?programmeId=0", "programmeId"],
    ["/api/cards?expiresBefore=2026-02-30", "expiresBefore"],
    ["/api/cards?pageSize=101", "pageSize"],
    ["/api/cards/1/ledger?kind=Gift", "kind"],
    ["/api/programmes?isActive=yes", "isActive"],
    ["/api/reports/summary?programmeId=x", "programmeId"],
    ["/api/audit?from=today", "from"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code, a message and the details of a broken rule", async () => {
    const card = await t.api.activated(50);
    expect(problem(await t.api.redeem(card.id, 60), 422)).toEqual({
      type: "https://tools.ietf.org/html/rfc4918#section-11.2",
      status: 422,
      title: "A business rule was broken.",
      code: "insufficient_balance",
      detail: `Card ${card.code} holds 50.00, less than 60.00.`,
      balance: 50,
    });
  });

  it("call a move the status does not allow a conflict", async () => {
    const card = await t.api.issue();
    expect(problem(await t.api.block(card.id), 409)).toMatchObject({ status: 409, code: "invalid_status_transition" });
  });
});
