export const CardCodeLength = 16;

/** The Luhn check digit for a string of digits. */
export function checkDigit(digits: string): number {
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 0) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** A card code: 15 digits and their check digit. */
export function cardCode(serial: string): string {
  if (!new RegExp(`^\\d{${CardCodeLength - 1}}$`).test(serial)) {
    throw new Error(`A card serial has ${CardCodeLength - 1} digits, not "${serial}".`);
  }
  return `${serial}${checkDigit(serial)}`;
}

/** A code as typed, maybe with spaces or dashes, as its 16 digits; null when it is not a valid card code. */
export function normalizedCode(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  if (!new RegExp(`^\\d{${CardCodeLength}}$`).test(digits)) {
    return null;
  }
  return checkDigit(digits.slice(0, -1)) === Number(digits.slice(-1)) ? digits : null;
}
