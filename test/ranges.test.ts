import { describe, expect, it } from "vitest";
import { formatRanges, parseRanges } from "../src/core/ranges.js";

describe("page ranges", () => {
  it("parses a batch with single pages and ranges", () => {
    expect(parseRanges("4, 10-25, 64, 188-658")).toEqual([
      { from: 4, to: 4 },
      { from: 10, to: 25 },
      { from: 64, to: 64 },
      { from: 188, to: 658 },
    ]);
  });

  it("merges overlapping and adjacent ranges and formats them compactly", () => {
    expect(formatRanges(parseRanges("8,1-3,4,2-5"))).toBe("1-5,8");
  });

  it.each(["", "0", "5-3", "a", "1-", "1,,2"])("rejects %j", (text) => {
    expect(() => parseRanges(text)).toThrow(RangeError);
  });
});
