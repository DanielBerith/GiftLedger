import { SystemActor, type Clock } from "../../application/common/ports.js";
import type { Services } from "../../application/services.js";
import { addDays, atTime, dateOf } from "../../domain/common/dates.js";
import { ManualClock } from "../time/clocks.js";

const manager = "user1";
const clerk = "user2";
const till = "till-01";

/** The days of history the seed replays, the last of them yesterday. */
const Days = 150;

type Step = { day: number; hour: number; run: () => Promise<unknown> };

/**
 * Replays 150 days of card use up to yesterday through the same rules, with the expiry job every night: four
 * programmes (one switched off), cards that were never activated, used in part and in full, topped up to the
 * maximum, refunded, transferred, blocked, unblocked, expired with and without a balance to write off, cards whose
 * balance went low, and a redemption sent twice with one idempotency key.
 */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).programmes.list({}).totalCount > 0) {
    return false;
  }
  const start = addDays(dateOf(clock.now()), -Days - 1);
  const past = new ManualClock(atTime(start, 0));
  const { programmes, cards, money, expiry } = servicesAt(past);
  const steps: Step[] = [];
  const at = (day: number, hour: number, run: () => Promise<unknown>) => steps.push({ day, hour, run });
  const ids = new Map<string, number>();
  const id = (name: string) => ids.get(name) ?? 0;
  let keys = 0;
  const key = () => `seed-${String(++keys).padStart(4, "0")}`;

  const issue = (day: number, programmeId: number, ...names: string[]) =>
    at(day, 9, async () => {
      for (const name of names) {
        ids.set(name, (await cards.issue(clerk, { programmeId })).id);
      }
    });
  const activate = (name: string, day: number, amount: number) => at(day, 10, () => money.activate(clerk, id(name), { amount }, key()));
  const topUp = (name: string, day: number, amount: number) => at(day, 11, () => money.topUp(clerk, id(name), { amount }, key()));
  const redeem = (name: string, day: number, amount: number, operationKey?: string) =>
    at(day, 12, async () => {
      const { result } = await money.redeem(
        till,
        id(name),
        { amount, reference: `TILL-${String(day).padStart(4, "0")}` },
        operationKey ?? key(),
      );
      ids.set(`${name}@${day}`, result.entry.id);
    });
  const refund = (name: string, day: number, redeemedOn: number, amount: number) =>
    at(day, 13, () => money.refund(till, id(name), { redemptionId: id(`${name}@${redeemedOn}`), amount, reference: "RETURN" }, key()));
  const transfer = (from: string, to: string, day: number, amount: number) =>
    at(day, 14, () => money.transfer(clerk, { fromCardId: id(from), toCardId: id(to), amount }, key()));
  const block = (name: string, day: number, reason: string) => at(day, 15, () => cards.block(manager, id(name), { reason }));
  const unblock = (name: string, day: number, reason: string) => at(day, 15, () => cards.unblock(manager, id(name), { reason }));

  at(0, 8, async () => {
    const programme = (
      code: string,
      name: string,
      expiryMonths: number,
      minLoad: number,
      maxLoad: number,
      maxBalance: number,
      lowBalanceAt: number,
    ) => programmes.create(manager, { code, name, expiryMonths, minLoad, maxLoad, maxBalance, lowBalanceAt });
    await programme("GIFT", "Gift card", 12, 10, 500, 1000, 20);
    await programme("PROMO", "Promotional card", 1, 5, 100, 100, 0);
    await programme("CORP", "Corporate card", 24, 50, 2000, 5000, 100);
    await programme("LEGACY", "Legacy card", 6, 10, 200, 200, 0);
  });

  // Issued in this order, so the ids run from 1 to 24.
  issue(1, 1, "gift-1", "gift-2", "gift-3");
  issue(1, 4, "legacy-1");
  issue(2, 1, "gift-4", "gift-5");
  issue(2, 4, "legacy-2");
  issue(3, 1, "gift-6", "gift-7");
  issue(5, 3, "corp-1", "corp-2", "corp-3");
  issue(10, 1, "gift-8");
  issue(12, 1, "gift-9");
  issue(18, 2, "promo-1", "promo-2", "promo-3");
  issue(28, 2, "promo-4");
  issue(100, 1, "gift-10");
  issue(100, 3, "corp-4");
  issue(120, 1, "gift-12");
  issue(128, 2, "promo-5", "promo-6");
  issue(140, 1, "gift-11");

  // Used in parts until the balance is low; spent in full after a top-up; refunded in full and in part.
  activate("gift-1", 1, 100);
  redeem("gift-1", 5, 30);
  redeem("gift-1", 20, 45.5);
  redeem("gift-1", 40, 10);
  activate("gift-2", 2, 250);
  topUp("gift-2", 30, 200);
  redeem("gift-2", 60, 450);
  activate("gift-3", 3, 50);
  redeem("gift-3", 10, 20);
  refund("gift-3", 12, 10, 20);
  redeem("gift-3", 50, 35);
  refund("gift-3", 52, 50, 10);
  // A transfer between gift cards, and one that empties a corporate card.
  activate("gift-4", 5, 500);
  activate("gift-5", 6, 25);
  transfer("gift-4", "gift-5", 25, 300);
  redeem("gift-5", 70, 100);
  activate("corp-2", 15, 1000);
  activate("corp-3", 16, 50);
  transfer("corp-2", "corp-3", 90, 1000);
  // Blocked for good, and blocked then unblocked.
  activate("gift-6", 8, 100);
  block("gift-6", 30, "Reported lost by the holder");
  activate("gift-7", 9, 75);
  block("gift-7", 15, "Unusual activity");
  unblock("gift-7", 18, "Checked with the holder");
  redeem("gift-7", 40, 75);
  // Loaded to the maximum balance, the smallest load, and a redemption sent twice with one key.
  activate("gift-9", 12, 500);
  topUp("gift-9", 13, 500);
  activate("gift-10", 100, 200);
  redeem("gift-10", 110, 40, "till-01-0110-0001");
  redeem("gift-10", 110, 40, "till-01-0110-0001");
  activate("gift-12", 120, 10);
  // Promotional cards last a month: expired with a balance, spent before expiring, and expired while blocked.
  activate("promo-1", 20, 50);
  activate("promo-2", 22, 100);
  redeem("promo-2", 30, 100);
  activate("promo-3", 25, 30);
  redeem("promo-3", 40, 12);
  activate("promo-4", 30, 40);
  block("promo-4", 35, "Card damaged");
  activate("promo-5", 130, 60);
  activate("promo-6", 135, 20);
  redeem("promo-6", 140, 5);
  // A corporate card topped up and run down below its low-balance mark.
  activate("corp-1", 7, 2000);
  topUp("corp-1", 37, 2000);
  redeem("corp-1", 45, 1500);
  redeem("corp-1", 80, 2420);
  // The legacy programme stops taking new cards; its active card can still be spent.
  activate("legacy-1", 1, 200);
  at(60, 16, () => programmes.setActive(manager, 4, false));
  redeem("legacy-1", 70, 50);

  for (let day = 1; day <= Days; day++) {
    at(day, 1, () => expiry.run(SystemActor));
  }
  const ordered = steps.map((step, order) => ({ ...step, order })).sort((a, b) => a.day - b.day || a.hour - b.hour || a.order - b.order);
  for (const step of ordered) {
    past.set(atTime(addDays(start, step.day), step.hour));
    await step.run();
  }
  return true;
}
