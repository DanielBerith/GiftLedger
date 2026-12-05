import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { Ids, startApp, type TestApp } from "../support/harness.js";

describe("the summary report", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
    // March: two gift cards loaded with 600, 75 spent; one more issued but never activated.
    const first = await t.api.activated(400);
    const second = await t.api.activated(200);
    await t.api.issue();
    ok(await t.api.redeem(first.id, 75));
    // April: a top-up, a redemption half refunded, a transfer to a promotional card, which then expires.
    t.api.on("2026-04-10");
    ok(await t.api.topUp(second.id, 100));
    const redemption = await t.api.redemption(second.id, 50);
    ok(await t.api.refund(second.id, redemption, 25));
    const promo = await t.api.activated(10, Ids.promo);
    ok(await t.api.transfer(first.id, promo.id, 40));
    t.api.on("2026-05-11");
    await t.api.expiryRun();
  });

  afterEach(async () => {
    await t.close();
  });

  const summary = (query = "") => t.client.getOk(`/api/reports/summary${query}`);

  it("shows issued, loaded, redeemed, expired and outstanding amounts up to today", async () => {
    const report = await summary();
    expect(report).toMatchObject({ from: null, to: "2026-05-11" });
    expect(report.programmes).toEqual([
      {
        programmeId: 1,
        programmeCode: "GIFT",
        cardsIssued: 3,
        cardsActivated: 2,
        openingBalance: 0,
        loaded: 700,
        refunded: 25,
        transferredIn: 0,
        redeemed: 125,
        transferredOut: 40,
        expired: 0,
        outstanding: 560,
      },
      {
        programmeId: 2,
        programmeCode: "PROMO",
        cardsIssued: 1,
        cardsActivated: 1,
        openingBalance: 0,
        loaded: 10,
        refunded: 0,
        transferredIn: 40,
        redeemed: 0,
        transferredOut: 0,
        expired: 50,
        outstanding: 0,
      },
    ]);
    expect(report.total).toMatchObject({ cardsIssued: 4, loaded: 710, redeemed: 125, expired: 50, outstanding: 560 });
  });

  it("starts a period from what the cards held before it", async () => {
    const april = await summary("?from=2026-04-01&to=2026-04-30");
    expect(april.programmes[0]).toMatchObject({
      cardsIssued: 0,
      cardsActivated: 0,
      openingBalance: 525,
      loaded: 100,
      redeemed: 50,
      refunded: 25,
      transferredOut: 40,
      outstanding: 560,
    });
    expect(april.programmes[1]).toMatchObject({
      cardsIssued: 1,
      openingBalance: 0,
      loaded: 10,
      transferredIn: 40,
      expired: 0,
      outstanding: 50,
    });
    const march = await summary("?to=2026-03-31");
    expect(march.total).toMatchObject({ cardsIssued: 3, cardsActivated: 2, loaded: 600, redeemed: 75, outstanding: 525 });
  });

  it("is given for one programme", async () => {
    const report = await summary(`?programmeId=${Ids.promo}`);
    expect(report.programmes.map((row: any) => row.programmeCode)).toEqual(["PROMO"]);
    expect(report.total).toMatchObject({ expired: 50, cardsIssued: 1 });
    expect(problem(await t.client.get("/api/reports/summary?programmeId=9"), 404).detail).toBe("Programme 9 was not found.");
  });

  it("checks the period", async () => {
    expect(fieldErrors(problem(await t.client.get("/api/reports/summary?from=2026-05-01&to=2026-04-01"), 400), "to")).toEqual([
      "Must be on or after from.",
    ]);
    expect(fieldErrors(problem(await t.client.get("/api/reports/summary?from=2026-13-01"), 400), "from")).toEqual([
      "Must be a date in the form yyyy-mm-dd.",
    ]);
  });
});
