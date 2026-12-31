import { describe, expect, it } from "vitest";
import { generatePassword } from "../src/core/password.js";

/** A fake random source that hands out the given bytes one by one, cycling forever. */
function stream(...values: number[]): (bytes: Uint8Array) => void {
  let next = 0;
  return (bytes) => {
    for (let i = 0; i < bytes.length; i++) {
      const value = values[next % values.length];
      if (value === undefined) throw new Error("empty byte stream");
      bytes[i] = value;
      next++;
    }
  };
}

const ALLOWED = /^[abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/;

describe("password generator", () => {
  it("makes 16 characters from the allowed alphabet only", () => {
    for (let i = 0; i < 200; i++) {
      expect(generatePassword()).toMatch(ALLOWED);
    }
  });

  it("never uses look-alike characters l, I, O or o", () => {
    for (let i = 0; i < 200; i++) {
      expect(generatePassword()).not.toMatch(/[lIOo]/);
    }
  });

  it("maps fixed random bytes to a known password", () => {
    const password = generatePassword(stream(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15));
    expect(password).toBe("abcdefghijkmnpqr");
  });

  it("maps the largest accepted byte to the last character", () => {
    // 223 is the last byte below the limit 224 = 4 * 56; 223 % 56 = 55 picks "9".
    expect(generatePassword(stream(223))).toBe("9999999999999999");
  });

  it("skips bytes at or above the limit instead of wrapping them", () => {
    // 224..255 would bias the first characters if reduced with modulo; they must be skipped.
    const values = [224, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    expect(generatePassword(stream(...values))).toBe("abcdefghijkmnpqr");
  });
});
