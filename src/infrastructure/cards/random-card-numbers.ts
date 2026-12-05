import { randomInt } from "node:crypto";
import type { CardNumbers } from "../../application/cards/card-numbers.js";

/** Card serials from a cryptographic random source, so a code can't be guessed from another. */
export class RandomCardNumbers implements CardNumbers {
  next(): string {
    return Array.from({ length: 15 }, () => randomInt(10)).join("");
  }
}
