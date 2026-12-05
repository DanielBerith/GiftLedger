import { describe, expect, it } from "vitest";
import { cardCode, checkDigit, normalizedCode } from "../../../src/domain/cards/card-code.js";

describe("card codes", () => {
  it.each([
    ["7992739871", 3],
    ["100000000000001", 6],
    ["000000000000000", 0],
    ["123456789012345", 2],
  ])("give %s the check digit %s", (digits, digit) => {
    expect(checkDigit(digits)).toBe(digit);
  });

  it("are 15 digits and their check digit", () => {
    expect(cardCode("100000000000001")).toBe("1000000000000016");
    expect(() => cardCode("12345")).toThrow('A card serial has 15 digits, not "12345".');
    expect(() => cardCode("10000000000000a")).toThrow();
  });

  it("are read with spaces or dashes", () => {
    expect(normalizedCode("1000 0000 0000 0016")).toBe("1000000000000016");
    expect(normalizedCode("1000-0000-0000-0016")).toBe("1000000000000016");
  });

  it.each(["1000000000000017", "100000000000001", "10000000000000166", "1000 0000 0000 001X", ""])("refuse %j", (input) => {
    expect(normalizedCode(input)).toBeNull();
  });

  it("catch every mistyped digit", () => {
    const code = cardCode("123456789012345");
    for (let position = 0; position < code.length; position++) {
      for (let digit = 0; digit <= 9; digit++) {
        const typed = `${code.slice(0, position)}${digit}${code.slice(position + 1)}`;
        expect(normalizedCode(typed) === null).toBe(typed !== code);
      }
    }
  });

  it("catch every swap of two neighbouring digits but 09 and 90", () => {
    const code = cardCode("123456789012345");
    const swapped = (position: number) => `${code.slice(0, position)}${code[position + 1]}${code[position]}${code.slice(position + 2)}`;
    const missed = Array.from({ length: code.length - 1 }, (_, position) => position).filter(
      (position) => normalizedCode(swapped(position)) !== null,
    );
    expect(missed.map((position) => code.slice(position, position + 2))).toEqual(["90"]);
  });
});
