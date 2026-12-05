import { expect } from "vitest";
import { cardCode } from "../../../src/domain/cards/card-code.js";
import { Card, type Operation } from "../../../src/domain/cards/card.js";
import { DomainError, BusinessRuleError } from "../../../src/domain/common/errors.js";
import { Programme, type ProgrammeTerms } from "../../../src/domain/programmes/programme.js";

/** Monday 16 March 2026. */
export const Now = new Date("2026-03-16T09:00:00Z");

/** Cards last a year; a load is 10.00 to 500.00, a card holds up to 1,000.00 and is low at 20.00 or less. */
export const GiftTerms: ProgrammeTerms = {
  name: "Gift card",
  expiryMonths: 12,
  minLoad: 10,
  maxLoad: 500,
  maxBalance: 1000,
  lowBalanceAt: 20,
};

export function programme(terms: Partial<ProgrammeTerms> = {}, id = 1): Programme {
  const created = Programme.create(`gift-${id}`, { ...GiftTerms, ...terms });
  created.assignId(id);
  return created;
}

let operations = 0;

/** An operation with a new key, at <now>. */
export function op(now = Now, reference: string | null = null): Operation {
  operations++;
  return { key: `k-${operations}`, reference, now };
}

/** A moment <days> after the start. */
export function later(days: number, hour = 9): Date {
  return new Date(Now.getTime() + days * 86_400_000 + (hour - 9) * 3_600_000);
}

export function issued(owner = programme(), id = 7): Card {
  const card = Card.issue(owner, cardCode(`10000000000000${id}`.slice(-15)), Now);
  card.assignId(id);
  return card;
}

/** A card activated at the start with <amount>. */
export function active(amount = 100, owner = programme(), id = 7): Card {
  const card = issued(owner, id);
  card.activate(owner, amount, op());
  card.dequeueEvents();
  return card;
}

export function expectRule(action: () => unknown, code: string, message?: string): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe(code);
    if (message !== undefined) {
      expect((error as DomainError).message).toBe(message);
    }
    return;
  }
  expect.fail(`Expected the rule ${code} to be broken.`);
}

export function ruleExtensions(action: () => unknown): Record<string, unknown> | undefined {
  try {
    action();
  } catch (error) {
    return error instanceof BusinessRuleError ? error.extensions : undefined;
  }
  return undefined;
}
