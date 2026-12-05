import { describe, expect, it } from "vitest";
import { cardCode, normalizedCode } from "../../../src/domain/cards/card-code.js";
import { RandomCardNumbers } from "../../../src/infrastructure/cards/random-card-numbers.js";

describe("random card numbers", () => {
  it("are 15 digits that make a valid card code", () => {
    const numbers = new RandomCardNumbers();
    for (let draw = 0; draw < 50; draw++) {
      const serial = numbers.next();
      expect(serial).toMatch(/^\d{15}$/);
      expect(normalizedCode(cardCode(serial))).toBe(cardCode(serial));
    }
  });

  it("do not repeat", () => {
    const numbers = new RandomCardNumbers();
    const drawn = new Set(Array.from({ length: 1000 }, () => numbers.next()));
    expect(drawn.size).toBe(1000);
  });
});
