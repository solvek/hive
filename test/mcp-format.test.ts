import { describe, expect, it } from "vitest";
import type { Page } from "../src/core/types.js";
import { formatCounts, formatRuns } from "../src/mcp/format.js";

function pages(from: number, to: number, status: string, extra: Partial<Page> = {}): Page[] {
  return Array.from({ length: to - from + 1 }, (_, i) => ({
    chapter: "f12",
    number: from + i,
    status,
    busy: false,
    ...extra,
  }));
}

describe("formatRuns", () => {
  it("prints equal consecutive pages as one line", () => {
    const input = [
      ...pages(101, 120, "new"),
      ...pages(81, 100, "new", { busy: true }),
      ...pages(1, 80, "done"),
    ];
    expect(formatRuns(input)).toBe("1-80 done\n81-100 new busy\n101-120 new");
  });

  it("breaks a run at a gap and at other attributes", () => {
    const input = [
      ...pages(1, 2, "new"),
      ...pages(4, 4, "new"),
      ...pages(5, 5, "new", { attrs: { note: "torn page" } }),
    ];
    expect(formatRuns(input)).toBe('1-2 new\n4 new\n5 new note="torn page"');
  });
});

describe("formatCounts", () => {
  const counts = {
    total: 5,
    busy: 1,
    byStatus: [
      { name: "todo", pages: 4, final: false },
      { name: "in work", pages: 0, final: false },
      { name: "done", pages: 1, final: true },
      { name: "duplicate", pages: 0, final: true },
    ],
  };

  it("leaves out statuses without pages", () => {
    expect(formatCounts(counts)).toBe("todo:4 done:1 (1 busy)");
  });

  it("names every status and marks final ones when all are asked for", () => {
    expect(formatCounts(counts, true)).toBe('todo:4 "in work":0 done*:1 duplicate*:0 (1 busy)');
  });
});
