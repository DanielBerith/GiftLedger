import { BusinessRuleError } from "./errors.js";
import { Formats } from "./formats.js";
import { hasAtMostDecimals } from "./numbers.js";

export const MaxAmount = 1_000_000;

/** An amount of money: more than zero, whole cents, at most a million. */
export function checkedAmount(value: number, field: string): number {
  if (!Number.isFinite(value) || value <= 0 || value > MaxAmount || !hasAtMostDecimals(value, 2)) {
    throw new BusinessRuleError("invalid_amount", `${field} must be more than 0 and at most ${Formats.amount(MaxAmount)}, in whole cents.`);
  }
  return value;
}
