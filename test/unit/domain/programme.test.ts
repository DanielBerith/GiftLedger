import { describe, expect, it } from "vitest";
import { Programme } from "../../../src/domain/programmes/programme.js";
import { expectRule, GiftTerms, programme, ruleExtensions } from "../support/test-data.js";

describe("a programme", () => {
  it("is created active with an upper-case code", () => {
    expect(programme().state).toMatchObject({ code: "GIFT-1", ...GiftTerms, isActive: true });
  });

  it.each([
    [{ minLoad: 600 }, "The minimum load can't be above the maximum load, nor the maximum load above the maximum balance."],
    [{ maxLoad: 1200 }, "The minimum load can't be above the maximum load, nor the maximum load above the maximum balance."],
    [{ lowBalanceAt: 1000 }, "The low-balance mark is from 0 up to less than the maximum balance."],
    [{ lowBalanceAt: -1 }, "The low-balance mark is from 0 up to less than the maximum balance."],
    [{ lowBalanceAt: 2.005 }, "The low-balance mark is from 0 up to less than the maximum balance."],
  ])("refuses the limits %j", (terms, message) => {
    expectRule(() => programme(terms), "invalid_limits", message);
  });

  it("checks each amount and the months", () => {
    expectRule(
      () => programme({ minLoad: 0 }),
      "invalid_amount",
      "Minimum load must be more than 0 and at most 1,000,000.00, in whole cents.",
    );
    expectRule(
      () => programme({ maxBalance: 2_000_000 }),
      "invalid_amount",
      "Maximum balance must be more than 0 and at most 1,000,000.00, in whole cents.",
    );
    expectRule(() => programme({ expiryMonths: 0 }), "out_of_range", "Expiry months must be between 1 and 120.");
    expectRule(() => programme({ expiryMonths: 121 }), "out_of_range");
  });

  it("can have no low-balance mark", () => {
    expect(programme({ lowBalanceAt: 0 }).state.lowBalanceAt).toBe(0);
  });

  it("changes its terms", () => {
    const one = programme();
    one.change({ ...GiftTerms, name: "Gift card 2026", maxBalance: 2000 });
    expect(one.state).toMatchObject({ name: "Gift card 2026", maxBalance: 2000 });
  });

  it("loads from the minimum to the maximum", () => {
    const one = programme();
    expect(() => one.checkLoad(10, 0)).not.toThrow();
    expect(() => one.checkLoad(500, 0)).not.toThrow();
    expectRule(() => one.checkLoad(9.99, 0), "invalid_load", "A load on programme GIFT-1 is from 10.00 to 500.00.");
    expectRule(() => one.checkLoad(500.01, 0), "invalid_load");
    expect(ruleExtensions(() => one.checkLoad(5, 0))).toEqual({ minLoad: 10, maxLoad: 500 });
    expectRule(() => one.checkLoad(10.001, 0), "invalid_amount");
  });

  it("keeps a card within its maximum balance", () => {
    const one = programme();
    expect(() => one.checkLoad(250, 750)).not.toThrow();
    expectRule(
      () => one.checkLoad(250, 750.01),
      "balance_limit",
      "A card on programme GIFT-1 holds at most 1,000.00; this one can take 249.99 more.",
    );
    expect(ruleExtensions(() => one.checkRoom(10, 1000))).toEqual({ room: 0 });
    expect(() => one.checkRoom(0.01, 999.99)).not.toThrow();
  });

  it("is switched off and on", () => {
    const one = programme();
    one.setActive(false);
    expectRule(() => one.ensureActive(), "programme_inactive", "Programme GIFT-1 is inactive.");
    expectRule(() => one.setActive(false), "programme_already_inactive", "Programme GIFT-1 is already inactive.");
    one.setActive(true);
    expect(() => one.ensureActive()).not.toThrow();
  });

  it("restores its state as stored", () => {
    const state = { ...programme().state, id: 4, version: 3 };
    expect(Programme.restore(state).state).toEqual(state);
  });
});
