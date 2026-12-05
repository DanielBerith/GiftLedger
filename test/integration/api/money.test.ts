import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { Ids, StartTime, startApp, type TestApp } from "../support/harness.js";

describe("money on a card", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("is first loaded by the activation, which sets the expiry date", async () => {
    const card = await t.api.issue();
    const answer = ok(await t.api.activate(card.id, 100, { key: "sale-0001", reference: "SALE-1" }));
    expect(answer).toMatchObject({
      operationKey: "sale-0001",
      kind: "Activation",
      card: { id: card.id, status: "Active", balance: 100, activatedAt: StartTime.toISOString(), expiresOn: "2027-03-16" },
      entry: { cardId: card.id, kind: "Activation", amount: 100, balanceAfter: 100, operationKey: "sale-0001", reference: "SALE-1" },
    });
    expect(t.events.received("CardActivated")).toEqual([
      { type: "CardActivated", occurredAt: StartTime, cardId: card.id, programmeId: Ids.gift, amount: 100, expiresOn: "2027-03-16" },
    ]);
  });

  it("is activated once, within the programme's load limits", async () => {
    const card = await t.api.issue();
    expect(problem(await t.api.activate(card.id, 9.99), 422)).toMatchObject({
      code: "invalid_load",
      detail: "A load on programme GIFT is from 10.00 to 500.00.",
      minLoad: 10,
      maxLoad: 500,
    });
    expect(problem(await t.api.activate(card.id, 500.01), 422).code).toBe("invalid_load");
    ok(await t.api.activate(card.id, 500));
    expect(problem(await t.api.activate(card.id, 100), 409).detail).toBe("Card cannot move from Active to Active.");
  });

  it("is topped up to the maximum balance and no further", async () => {
    const card = await t.api.activated(500);
    expect(ok(await t.api.topUp(card.id, 400)).card.balance).toBe(900);
    expect(problem(await t.api.topUp(card.id, 100.01), 422)).toMatchObject({
      code: "balance_limit",
      detail: "A card on programme GIFT holds at most 1,000.00; this one can take 100.00 more.",
      room: 100,
    });
    expect(ok(await t.api.topUp(card.id, 100)).entry).toMatchObject({ kind: "TopUp", amount: 100, balanceAfter: 1000 });
  });

  it("is redeemed in part and in full, each payment announced", async () => {
    const card = await t.api.activated(100);
    expect(ok(await t.api.redeem(card.id, 64.5, { reference: "TILL-1" }))).toMatchObject({
      kind: "Redemption",
      card: { balance: 35.5 },
      entry: { amount: -64.5, reference: "TILL-1" },
    });
    expect(ok(await t.api.redeem(card.id, 35.5)).card).toMatchObject({ balance: 0, status: "Active" });
    expect(t.events.received("CardRedeemed").map((event) => [event.type, (event as any).amount, (event as any).balance])).toEqual([
      ["CardRedeemed", 64.5, 35.5],
      ["CardRedeemed", 35.5, 0],
    ]);
  });

  it("never pays more than the card holds", async () => {
    const card = await t.api.activated(100);
    expect(problem(await t.api.redeem(card.id, 100.01), 422)).toMatchObject({
      code: "insufficient_balance",
      detail: `Card ${card.code} holds 100.00, less than 100.01.`,
      balance: 100,
    });
    expect((await t.api.card(card.id)).balance).toBe(100);
    expect(await t.api.ledger(card.id)).toHaveLength(1);
  });

  it("announces once that the balance is low", async () => {
    const card = await t.api.activated(100);
    ok(await t.api.redeem(card.id, 70));
    ok(await t.api.redeem(card.id, 15));
    ok(await t.api.redeem(card.id, 5));
    expect(t.events.received("BalanceLow")).toEqual([
      { type: "BalanceLow", occurredAt: StartTime, cardId: card.id, balance: 15, lowBalanceAt: 20 },
    ]);
  });

  it("is refunded to the card up to what a redemption paid", async () => {
    const card = await t.api.activated(100);
    const redemption = await t.api.redemption(card.id, 60);
    expect(ok(await t.api.refund(card.id, redemption, 25, { reference: "RETURN-1" }))).toMatchObject({
      kind: "Refund",
      card: { balance: 65 },
      entry: { kind: "Refund", amount: 25, refundOf: redemption, reference: "RETURN-1" },
    });
    expect(problem(await t.api.refund(card.id, redemption, 35.01), 422)).toMatchObject({
      code: "refund_too_large",
      detail: `Redemption ${redemption} can have 35.00 more refunded.`,
      refundable: 35,
    });
    ok(await t.api.refund(card.id, redemption, 35));
    expect((await t.api.card(card.id)).balance).toBe(100);
  });

  it("is refunded against a redemption of the same card only", async () => {
    const card = await t.api.activated(100);
    const other = await t.api.activated(100);
    const redemption = await t.api.redemption(other.id, 10);
    const activation = (await t.api.ledger(card.id))[0].id;
    expect(problem(await t.api.refund(card.id, redemption, 5), 422)).toMatchObject({
      code: "not_a_redemption",
      detail: `Card ${card.code} has no redemption ${redemption}.`,
    });
    expect(problem(await t.api.refund(card.id, activation, 5), 422).code).toBe("not_a_redemption");
    expect(fieldErrors(problem(await t.api.send(`/api/cards/${card.id}/refunds`, { amount: 5 }), 400), "redemptionId")).toEqual([
      "Required.",
    ]);
  });

  it("is transferred to another card, each side naming the other", async () => {
    const from = await t.api.activated(300);
    const to = await t.api.activated(50);
    const answer = ok(await t.api.transfer(from.id, to.id, 120, { key: "move-1", reference: "MERGE" }));
    expect(answer).toMatchObject({
      operationKey: "move-1",
      kind: "Transfer",
      amount: 120,
      from: {
        card: { id: from.id, balance: 180 },
        entry: { kind: "TransferOut", amount: -120, counterpartCardId: to.id, reference: "MERGE" },
      },
      to: { card: { id: to.id, balance: 170 }, entry: { kind: "TransferIn", amount: 120, counterpartCardId: from.id, reference: "MERGE" } },
    });
  });

  it("is transferred in full, within what the other card's programme lets it hold", async () => {
    const from = await t.api.activated(150);
    const promo = await t.api.activated(20, Ids.promo);
    expect(problem(await t.api.transfer(from.id, promo.id, 80.01), 422)).toMatchObject({ code: "balance_limit", room: 80 });
    ok(await t.api.transfer(from.id, promo.id, 80));
    const back = ok(await t.api.transfer(promo.id, from.id, 100));
    expect([back.from.card.balance, back.to.card.balance]).toEqual([0, 170]);
  });

  it("is transferred between two usable cards", async () => {
    const from = await t.api.activated(100);
    const waiting = await t.api.issue();
    expect(problem(await t.api.transfer(from.id, from.id, 10), 422).code).toBe("same_card");
    expect(problem(await t.api.transfer(from.id, waiting.id, 10), 422).code).toBe("card_inactive");
    expect(problem(await t.api.transfer(from.id, 99, 10), 404).detail).toBe("Card 99 was not found.");
    expect(problem(await t.api.transfer(from.id, (await t.api.activated(10)).id, 100.5), 422).code).toBe("insufficient_balance");
    expect((await t.api.card(from.id)).balance).toBe(100);
  });

  it("does not move on a card that is not activated, blocked or past its last day", async () => {
    const waiting = await t.api.issue();
    expect(problem(await t.api.redeem(waiting.id, 10), 422)).toMatchObject({
      code: "card_inactive",
      detail: `Card ${waiting.code} is not activated yet.`,
    });
    const card = await t.api.activated(100);
    t.api.on("2027-03-16", 23);
    ok(await t.api.redeem(card.id, 10));
    t.api.on("2027-03-17", 0);
    expect(problem(await t.api.redeem(card.id, 10), 422)).toMatchObject({
      code: "card_expired",
      detail: `Card ${card.code} expired after 2027-03-16.`,
    });
  });

  it.each([
    [{}, "amount", "Required."],
    [{ amount: 0 }, "amount", "Must be greater than 0."],
    [{ amount: 10.001 }, "amount", "Can have at most 2 decimals."],
    [{ amount: "10" }, "amount", "Must be a number."],
    [{ amount: 2_000_000 }, "amount", "Must be at most 1000000."],
    [{ amount: 10, reference: "x".repeat(61) }, "reference", "Must be at most 60 characters."],
  ])("checks the request %j", async (body, field, message) => {
    const card = await t.api.activated(100);
    expect(fieldErrors(problem(await t.api.send(`/api/cards/${card.id}/redemptions`, body), 400), field)).toEqual([message]);
  });

  it("answers 404 for a card that does not exist", async () => {
    expect(problem(await t.api.redeem(99, 10), 404).detail).toBe("Card 99 was not found.");
    expect(problem(await t.api.activate(99, 10), 404).detail).toBe("Card 99 was not found.");
  });
});
