import { describe, expect, it } from "vitest";
import { MoneyOperation } from "../../../src/domain/operations/money-operation.js";
import { summaryOf, type EntryTotal } from "../../../src/domain/reports/summary.js";
import { expectRule, Now, ruleExtensions } from "../support/test-data.js";

describe("a money operation", () => {
  const response = { card: { id: 7, balance: 60 } };
  const fingerprint = JSON.stringify({ cardId: 7, amount: 40 });

  it("gives the first answer to the same request again", () => {
    const operation = MoneyOperation.record("k-1", "Redemption", fingerprint, response, Now);
    expect(operation.state).toMatchObject({ key: "k-1", kind: "Redemption", recordedAt: Now.toISOString() });
    expect(operation.replay("Redemption", fingerprint)).toEqual(response);
  });

  it("keeps its own copy of the answer", () => {
    const answer = { card: { id: 7, balance: 60 } };
    const operation = MoneyOperation.record("k-1", "Redemption", fingerprint, answer, Now);
    answer.card.balance = 0;
    const replayed = operation.replay("Redemption", fingerprint) as typeof answer;
    replayed.card.balance = -1;
    expect(operation.replay("Redemption", fingerprint)).toEqual(response);
  });

  it("refuses another request under the key", () => {
    const operation = MoneyOperation.record("k-1", "Redemption", fingerprint, response, Now);
    expectRule(
      () => operation.replay("Redemption", JSON.stringify({ cardId: 7, amount: 41 })),
      "idempotency_key_reused",
      "Idempotency key k-1 was used for another request.",
    );
    expectRule(() => operation.replay("TopUp", fingerprint), "idempotency_key_reused");
    expect(ruleExtensions(() => operation.replay("TopUp", fingerprint))).toEqual({ kind: "Redemption" });
  });
});

describe("the summary", () => {
  const totals: EntryTotal[] = [
    { programmeId: 1, kind: "Activation", beforePeriod: true, amount: 500 },
    { programmeId: 1, kind: "Redemption", beforePeriod: true, amount: -120 },
    { programmeId: 1, kind: "Activation", beforePeriod: false, amount: 300 },
    { programmeId: 1, kind: "TopUp", beforePeriod: false, amount: 50.5 },
    { programmeId: 1, kind: "Redemption", beforePeriod: false, amount: -200.25 },
    { programmeId: 1, kind: "Refund", beforePeriod: false, amount: 20 },
    { programmeId: 1, kind: "TransferOut", beforePeriod: false, amount: -100 },
    { programmeId: 2, kind: "TransferIn", beforePeriod: false, amount: 100 },
    { programmeId: 2, kind: "Expiry", beforePeriod: false, amount: -30 },
    { programmeId: 2, kind: "Activation", beforePeriod: true, amount: 30 },
  ];
  const counts = [{ programmeId: 1, issued: 4, activated: 3 }];

  it("shows what came on and what left each programme's cards in the period", () => {
    const { programmes } = summaryOf([1, 2, 3], totals, counts);
    expect(programmes[0]).toEqual({
      programmeId: 1,
      cardsIssued: 4,
      cardsActivated: 3,
      openingBalance: 380,
      loaded: 350.5,
      refunded: 20,
      transferredIn: 0,
      redeemed: 200.25,
      transferredOut: 100,
      expired: 0,
      outstanding: 450.25,
    });
    expect(programmes[1]).toMatchObject({ openingBalance: 30, transferredIn: 100, expired: 30, outstanding: 100, cardsIssued: 0 });
    expect(programmes[2]).toMatchObject({ openingBalance: 0, outstanding: 0 });
  });

  it("adds the programmes up", () => {
    expect(summaryOf([1, 2], totals, counts).total).toEqual({
      cardsIssued: 4,
      cardsActivated: 3,
      openingBalance: 410,
      loaded: 350.5,
      refunded: 20,
      transferredIn: 100,
      redeemed: 200.25,
      transferredOut: 100,
      expired: 30,
      outstanding: 550.25,
    });
  });

  it("is empty without programmes", () => {
    expect(summaryOf([], totals, counts)).toMatchObject({ programmes: [], total: { outstanding: 0, cardsIssued: 0 } });
  });
});
