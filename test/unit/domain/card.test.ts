import { describe, expect, it } from "vitest";
import { Card } from "../../../src/domain/cards/card.js";
import { active, expectRule, issued, later, Now, op, programme, ruleExtensions } from "../support/test-data.js";

const kinds = (card: Card) => card.entries.map((entry) => [entry.state.kind, entry.state.amount, entry.state.balanceAfter]);

describe("issuing and activating a card", () => {
  it("issues an inactive card that holds nothing", () => {
    const card = issued();
    expect(card.state).toMatchObject({
      programmeId: 1,
      code: "1000000000000073",
      status: "Inactive",
      issuedAt: Now.toISOString(),
      activatedAt: null,
      expiresOn: null,
    });
    expect([card.balance, card.entries]).toEqual([0, []]);
  });

  it("issues on an active programme only", () => {
    const off = programme();
    off.setActive(false);
    expectRule(() => issued(off), "programme_inactive");
  });

  it("activates with a first load and an expiry date the programme's months later", () => {
    const card = issued();
    const operation = op(Now, "SALE-1");
    const entry = card.activate(programme(), 100, operation);
    expect(card.state).toMatchObject({ status: "Active", activatedAt: Now.toISOString(), expiresOn: "2027-03-16" });
    expect(entry.state).toEqual({
      kind: "Activation",
      amount: 100,
      balanceAfter: 100,
      occurredAt: Now.toISOString(),
      operationKey: operation.key,
      reference: "SALE-1",
      counterpartCardId: null,
      refundOf: null,
    });
    expect(card.dequeueEvents()).toEqual([
      { type: "CardActivated", occurredAt: Now, cardId: 7, programmeId: 1, amount: 100, expiresOn: "2027-03-16" },
    ]);
  });

  it("activates once, within the load limits, on an active programme", () => {
    expectRule(() => issued().activate(programme(), 600, op()), "invalid_load");
    const off = programme();
    const card = issued(off);
    off.setActive(false);
    expectRule(() => card.activate(off, 100, op()), "programme_inactive");
    expectRule(() => active().activate(programme(), 100, op()), "invalid_status_transition", "Card cannot move from Active to Active.");
  });

  it("is not activated again after being blocked and unblocked", () => {
    const card = active();
    card.block("Lost");
    expectRule(() => card.activate(programme(), 100, op()), "already_activated", "Card 1000000000000073 was activated on 2026-03-16.");
  });

  it("can't be used before activation", () => {
    expectRule(() => issued().redeem(programme(), 10, op()), "card_inactive", "Card 1000000000000073 is not activated yet.");
    expectRule(() => issued().topUp(programme(), 10, op()), "card_inactive");
  });
});

describe("topping up", () => {
  it("adds a load within the limits", () => {
    const card = active(100);
    card.topUp(programme(), 250.5, op());
    expect(kinds(card)).toEqual([
      ["Activation", 100, 100],
      ["TopUp", 250.5, 350.5],
    ]);
  });

  it("keeps the card within its maximum balance", () => {
    const card = active(500);
    card.topUp(programme(), 500, op());
    expectRule(
      () => card.topUp(programme(), 10, op()),
      "balance_limit",
      "A card on programme GIFT-1 holds at most 1,000.00; this one can take 0.00 more.",
    );
  });

  it("needs an active programme", () => {
    const owner = programme();
    const card = active(100, owner);
    owner.setActive(false);
    expectRule(() => card.topUp(owner, 50, op()), "programme_inactive");
  });
});

describe("redeeming", () => {
  it("pays in part or in full and announces each", () => {
    const card = active(100);
    card.redeem(programme(), 60, op(Now, "TILL-1"));
    card.redeem(programme(), 40, op());
    expect(kinds(card)).toEqual([
      ["Activation", 100, 100],
      ["Redemption", -60, 40],
      ["Redemption", -40, 0],
    ]);
    expect(card.dequeueEvents()).toEqual([
      { type: "CardRedeemed", occurredAt: Now, cardId: 7, amount: 60, balance: 40, reference: "TILL-1" },
      { type: "CardRedeemed", occurredAt: Now, cardId: 7, amount: 40, balance: 0, reference: null },
    ]);
  });

  it("never pays more than the card holds", () => {
    const card = active(50);
    expectRule(() => card.redeem(programme(), 50.01, op()), "insufficient_balance", "Card 1000000000000073 holds 50.00, less than 50.01.");
    expect(ruleExtensions(() => card.redeem(programme(), 60, op()))).toEqual({ balance: 50 });
    expectRule(() => card.redeem(programme(), 0, op()), "invalid_amount");
    expect(card.entries).toHaveLength(1);
  });

  it("announces a low balance when it falls to the mark, once", () => {
    const card = active(100);
    card.redeem(programme(), 79, op());
    card.redeem(programme(), 1, op());
    card.redeem(programme(), 5, op());
    const low = card.dequeueEvents().filter((event) => event.type === "BalanceLow");
    expect(low).toEqual([{ type: "BalanceLow", occurredAt: Now, cardId: 7, balance: 20, lowBalanceAt: 20 }]);
  });

  it("does not call an empty card low, nor any card of a programme without a mark", () => {
    const card = active(100);
    card.redeem(programme(), 100, op());
    const unmarked = programme({ lowBalanceAt: 0 });
    const other = active(100, unmarked);
    other.redeem(unmarked, 95, op());
    expect([...card.dequeueEvents(), ...other.dequeueEvents()].map((event) => event.type)).toEqual(["CardRedeemed", "CardRedeemed"]);
  });

  it("keeps working when the programme is switched off", () => {
    const owner = programme();
    const card = active(100, owner);
    owner.setActive(false);
    card.redeem(owner, 30, op());
    expect(card.balance).toBe(70);
  });
});

describe("refunding to the card", () => {
  it("gives back a redemption in parts up to what was paid", () => {
    const card = active(100);
    const redemption = card.redeem(programme(), 40, op());
    redemption.assignId(21);
    card.refund(21, 15, op(Now, "RETURN-1"));
    card.refund(21, 25, op());
    expect(kinds(card).slice(2)).toEqual([
      ["Refund", 15, 75],
      ["Refund", 25, 100],
    ]);
    expect(card.entries[2]?.state).toMatchObject({ refundOf: 21, reference: "RETURN-1" });
    expectRule(() => card.refund(21, 0.01, op()), "refund_too_large", "Redemption 21 can have 0.00 more refunded.");
  });

  it("is not held to the maximum balance, nor to an active programme", () => {
    const owner = programme();
    const card = active(500, owner);
    card.topUp(owner, 500, op());
    card.redeem(owner, 100, op()).assignId(21);
    card.topUp(owner, 100, op());
    owner.setActive(false);
    card.refund(21, 100, op());
    expect(card.balance).toBe(1100);
  });

  it("says how much is left to refund", () => {
    const card = active(100);
    card.redeem(programme(), 40, op()).assignId(21);
    card.refund(21, 15, op());
    expect(ruleExtensions(() => card.refund(21, 30, op()))).toEqual({ refundable: 25 });
  });

  it("refunds only a redemption of the card", () => {
    const card = active(100);
    card.entries[0]?.assignId(20);
    expectRule(() => card.refund(20, 10, op()), "not_a_redemption", "Card 1000000000000073 has no redemption 20.");
    expectRule(() => card.refund(99, 10, op()), "not_a_redemption");
  });
});

describe("transferring", () => {
  it("moves money from one card to another, each entry naming the other card", () => {
    const from = active(300, programme(), 7);
    const to = active(50, programme(), 8);
    const [out, into] = from.transferTo(to, programme(), programme(), 120, op());
    expect([out.state.kind, out.state.amount, out.state.counterpartCardId, from.balance]).toEqual(["TransferOut", -120, 8, 180]);
    expect([into.state.kind, into.state.amount, into.state.counterpartCardId, to.balance]).toEqual(["TransferIn", 120, 7, 170]);
    expect(out.state.operationKey).toBe(into.state.operationKey);
  });

  it("needs two usable cards, enough money and room on the other card", () => {
    const from = active(300, programme(), 7);
    const full = active(500, programme(), 8);
    full.topUp(programme(), 450, op());
    expectRule(() => from.transferTo(from, programme(), programme(), 10, op()), "same_card", "A transfer needs two different cards.");
    expectRule(() => from.transferTo(full, programme(), programme(), 300.01, op()), "insufficient_balance");
    expectRule(() => from.transferTo(full, programme(), programme(), 60, op()), "balance_limit");
    expectRule(() => from.transferTo(issued(programme(), 9), programme(), programme(), 10, op()), "card_inactive");
    expect(from.balance).toBe(300);
  });

  it("puts money only on a card of an active programme, and takes it from any", () => {
    const owner = programme();
    const other = programme({}, 2);
    const from = active(100, owner, 7);
    const to = active(10, other, 8);
    other.setActive(false);
    expectRule(() => from.transferTo(to, owner, other, 10, op()), "programme_inactive", "Programme GIFT-2 is inactive.");
    other.setActive(true);
    owner.setActive(false);
    from.transferTo(to, owner, other, 10, op());
    expect([from.balance, to.balance]).toEqual([90, 20]);
  });

  it("announces the low balance it leaves", () => {
    const from = active(100, programme(), 7);
    from.transferTo(active(10, programme(), 8), programme(), programme(), 85, op());
    expect(from.dequeueEvents()).toMatchObject([{ type: "BalanceLow", balance: 15 }]);
  });
});

describe("blocking", () => {
  it("stops every operation until the card is unblocked, with a reason each time", () => {
    const card = active(100);
    card.block(" Reported lost ");
    expect(card.state).toMatchObject({ status: "Blocked", statusReason: "Reported lost" });
    expectRule(() => card.redeem(programme(), 10, op()), "card_blocked", "Card 1000000000000073 is blocked: Reported lost.");
    expectRule(() => card.topUp(programme(), 10, op()), "card_blocked");
    card.unblock("Found again");
    expect(card.state).toMatchObject({ status: "Active", statusReason: "Found again" });
    card.redeem(programme(), 10, op());
    expect(card.balance).toBe(90);
  });

  it("blocks an active card only, and unblocks a blocked one only", () => {
    expectRule(() => issued().block("Lost"), "invalid_status_transition", "Card cannot move from Inactive to Blocked.");
    expectRule(() => active().unblock("Found"), "not_blocked", "Card 1000000000000073 is not blocked.");
    expectRule(() => active().block(" "), "required", "Reason is required.");
  });
});

describe("expiring", () => {
  it("can be used up to its last day, then not even before the job runs", () => {
    const card = active(100);
    card.redeem(programme(), 10, op(new Date("2027-03-16T23:00:00Z")));
    expectRule(
      () => card.redeem(programme(), 10, op(new Date("2027-03-17T00:00:00Z"))),
      "card_expired",
      "Card 1000000000000073 expired after 2027-03-16.",
    );
  });

  it("writes off what is left the day after the last day, and announces it", () => {
    const card = active(100);
    card.redeem(programme(), 30, op());
    card.dequeueEvents();
    expect(card.expire(new Date("2027-03-16T23:59:00Z"))).toBeNull();
    const moment = new Date("2027-03-17T00:30:00Z");
    expect(card.expire(moment)).toEqual({ expiresOn: "2027-03-16", writtenOff: 70 });
    expect(card.state).toMatchObject({ status: "Expired", expiredOn: "2027-03-17" });
    expect(card.entries.at(-1)?.state).toMatchObject({ kind: "Expiry", amount: -70, balanceAfter: 0, operationKey: null });
    expect(card.dequeueEvents()).toEqual([{ type: "CardExpired", occurredAt: moment, cardId: 7, expiresOn: "2027-03-16", writtenOff: 70 }]);
    expect(card.expire(later(400))).toBeNull();
  });

  it("writes nothing off an empty card", () => {
    const card = active(100);
    card.redeem(programme(), 100, op());
    expect(card.expire(later(400))).toEqual({ expiresOn: "2027-03-16", writtenOff: 0 });
    expect(card.entries.map((entry) => entry.state.kind)).toEqual(["Activation", "Redemption"]);
  });

  it("expires a blocked card, but never one that was not activated", () => {
    const card = active(100);
    card.block("Lost");
    expect(card.expire(later(400))?.writtenOff).toBe(100);
    expect(issued().expire(later(400))).toBeNull();
    expectRule(() => card.unblock("Found"), "not_blocked");
    expectRule(() => card.refund(1, 1, op(later(400))), "card_expired");
  });
});

describe("the balance", () => {
  it("is always the sum of the entries, and each entry keeps the balance after it", () => {
    const card = active(200);
    card.topUp(programme(), 99.99, op(later(1)));
    card.redeem(programme(), 0.33, op(later(2))).assignId(30);
    card.refund(30, 0.33, op(later(3)));
    card.redeem(programme(), 299.99, op(later(4)));
    expect(card.balance).toBe(0);
    expect(kinds(card).map(([, , after]) => after)).toEqual([200, 299.99, 299.66, 299.99, 0]);
    expect(Card.restore({ ...card.state }, card.entries).balance).toBe(0);
  });
});
