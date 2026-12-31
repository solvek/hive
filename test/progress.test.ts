import { describe, expect, it } from "vitest";
import { progress } from "../src/core/progress.js";

describe("progress", () => {
  it("gives zeros when the total is 0", () => {
    expect(progress({ total: 0, busy: 0, byStatus: [] })).toEqual({
      total: 0,
      busy: 0,
      busyPercent: 0,
      byStatus: [],
      done: 0,
      donePercent: 0,
    });
  });

  it("rounds down: 1 of 3 is 33 and 2 of 3 is 66", () => {
    const one = progress({
      total: 3,
      busy: 1,
      byStatus: [{ name: "todo", pages: 1, final: false }, { name: "done", pages: 2, final: true }],
    });
    expect(one.busyPercent).toBe(33);
    expect(one.byStatus).toEqual([
      { name: "todo", pages: 1, percent: 33 },
      { name: "done", pages: 2, percent: 66 },
    ]);

    const two = progress({
      total: 3,
      busy: 2,
      byStatus: [{ name: "todo", pages: 1, final: false }, { name: "done", pages: 2, final: true }],
    });
    expect(two.busyPercent).toBe(66);
  });

  it("counts done as the pages of final statuses", () => {
    const result = progress({
      total: 4,
      busy: 0,
      byStatus: [
        { name: "todo", pages: 1, final: false },
        { name: "review", pages: 1, final: false },
        { name: "done", pages: 2, final: true },
      ],
    });
    expect(result.done).toBe(2);
    expect(result.donePercent).toBe(50);
  });

  it("gives 100 when all pages are in a final status", () => {
    const result = progress({
      total: 100,
      busy: 0,
      byStatus: [{ name: "todo", pages: 0, final: false }, { name: "done", pages: 100, final: true }],
    });
    expect(result.donePercent).toBe(100);
    expect(result.done).toBe(100);
  });

  it("gives done 0 when there are no statuses", () => {
    const result = progress({ total: 5, busy: 2, byStatus: [] });
    expect(result.done).toBe(0);
    expect(result.donePercent).toBe(0);
    expect(result.busyPercent).toBe(40);
  });

  it("adds up several final statuses, wherever they stand", () => {
    const result = progress({
      total: 10,
      busy: 0,
      byStatus: [
        { name: "duplicate", pages: 3, final: true },
        { name: "todo", pages: 2, final: false },
        { name: "done", pages: 5, final: true },
      ],
    });
    expect(result.done).toBe(8);
    expect(result.donePercent).toBe(80);
  });
});
