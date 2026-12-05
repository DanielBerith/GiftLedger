import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;
  let cards: any[];

  beforeAll(async () => {
    t = await startApp({ seed: true });
    cards = (await t.client.getOk("/api/cards?pageSize=100")).items;
  });

  afterAll(async () => {
    await t.close();
  });

  const card = (id: number) => cards.find((one) => one.id === id);
  const kinds = async (id: number) => (await t.api.ledger(id, "?pageSize=100")).map((entry) => entry.kind).reverse();

  it("has four programmes, one switched off", async () => {
    const programmes = (await t.client.getOk("/api/programmes")).items;
    expect(programmes.map((one: any) => [one.code, one.isActive])).toEqual([
      ["CORP", true],
      ["GIFT", true],
      ["LEGACY", false],
      ["PROMO", true],
    ]);
  });

  it("has cards in every status", () => {
    const count = (status: string) => cards.filter((one) => one.status === status).length;
    expect([cards.length, count("Inactive"), count("Active"), count("Blocked"), count("Expired")]).toEqual([24, 4, 15, 1, 4]);
  });

  it("keeps every balance the sum of the card's entries", async () => {
    for (const one of cards) {
      const entries = await t.api.ledger(one.id, "?pageSize=100");
      const sum = Math.round(entries.reduce((total, entry) => total + entry.amount, 0) * 100) / 100;
      expect([one.id, sum, entries[0]?.balanceAfter ?? 0]).toEqual([one.id, one.balance, one.balance]);
    }
  });

  it("has cards spent in part, in full, refunded and transferred", async () => {
    expect(await kinds(1)).toEqual(["Activation", "Redemption", "Redemption", "Redemption"]);
    expect([card(1).balance, card(2).balance]).toEqual([14.5, 0]);
    expect(await kinds(3)).toEqual(["Activation", "Redemption", "Refund", "Redemption", "Refund"]);
    expect(await kinds(5)).toEqual(["Activation", "TransferOut"]);
    expect(await kinds(11)).toEqual(["Activation", "TransferOut"]);
    expect([card(11).balance, card(12).balance]).toEqual([0, 1050]);
  });

  it("has a card at its maximum balance and cards below their low-balance mark", () => {
    expect(card(14)).toMatchObject({ programmeCode: "GIFT", balance: 1000 });
    expect(card(10)).toMatchObject({ programmeCode: "CORP", balance: 80 });
  });

  it("has a blocked card, one unblocked again and one that expired while blocked", () => {
    expect(card(8)).toMatchObject({ status: "Blocked", statusReason: "Reported lost by the holder", balance: 100 });
    expect(card(9)).toMatchObject({ status: "Active", statusReason: "Checked with the holder" });
    expect(card(18)).toMatchObject({ status: "Expired", statusReason: "Card damaged" });
  });

  it("has promotional cards expired with and without a balance to write off", async () => {
    expect([15, 16, 17, 18].map((id) => card(id).status)).toEqual(["Expired", "Expired", "Expired", "Expired"]);
    expect((await t.api.ledger(15))[0]).toMatchObject({ kind: "Expiry", amount: -50 });
    expect(await kinds(16)).toEqual(["Activation", "Redemption"]);
    expect([card(22).status, card(23).status]).toEqual(["Active", "Active"]);
  });

  it("has one redemption from a request sent twice", async () => {
    expect(await kinds(19)).toEqual(["Activation", "Redemption"]);
    expect((await t.api.ledger(19))[0]).toMatchObject({ operationKey: "till-01-0110-0001", amount: -40 });
  });

  it("adds up in the summary", async () => {
    const { programmes, total } = await t.client.getOk("/api/reports/summary");
    expect(programmes.map((row: any) => [row.programmeCode, row.cardsIssued, row.outstanding])).toEqual([
      ["GIFT", 12, 1734.5],
      ["PROMO", 6, 75],
      ["CORP", 4, 1130],
      ["LEGACY", 2, 150],
    ]);
    expect(total).toMatchObject({ cardsIssued: 24, cardsActivated: 20, expired: 108, outstanding: 3089.5 });
    expect(cards.reduce((sum, one) => sum + one.balance, 0)).toBe(3089.5);
  });

  it("is added once", async () => {
    const { seedSampleData } = await import("../../../src/infrastructure/seeding/sample-data.js");
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
  });
});
