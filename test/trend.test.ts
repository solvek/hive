import { describe, expect, it } from "vitest";
import { seriesOf, SLOT_MS, SLOTS, slotTotals, type Snapshot } from "../src/core/trend.js";

const end = new Date("2030-01-02T12:00:00Z");
const ago = (slots: number): Date => new Date(end.getTime() - slots * SLOT_MS);
const at = (chapter: number, slots: number, ...counts: number[]): Snapshot => ({ chapter, slot: ago(slots), counts });

describe("half hours of a day", () => {
  it("are 48", () => {
    expect([SLOTS, SLOT_MS * SLOTS]).toEqual([48, 24 * 3600 * 1000]);
  });

  it("are unknown while nothing is recorded", () => {
    expect(slotTotals([], end, 2)).toEqual(new Array(48).fill(null));
  });

  it("keep the last record until the next one", () => {
    const points = slotTotals([at(1, 10, 3, 1), at(1, 2, 2, 2)], end, 2);
    expect(points).toHaveLength(48);
    expect(points[36]).toBeNull();
    expect(points[37]).toEqual([3, 1]);
    expect(points[44]).toEqual([3, 1]);
    expect(points[45]).toEqual([2, 2]);
    expect(points[47]).toEqual([2, 2]);
  });

  it("start from the latest record before the day, whatever the order of the rows", () => {
    const points = slotTotals([at(1, 60, 1, 3), at(1, 200, 4, 0)], end, 2);
    expect(points[0]).toEqual([1, 3]);
    expect(points[47]).toEqual([1, 3]);
  });

  it("add up chapters; one that appears later counts from then on", () => {
    const points = slotTotals([at(2, 1, 0, 5), at(1, 90, 4, 0), at(1, 0, 3, 1)], end, 2);
    expect(points[0]).toEqual([4, 0]);
    expect(points[46]).toEqual([4, 5]);
    expect(points[47]).toEqual([3, 6]);
  });

  it("leave out records after the end", () => {
    expect(slotTotals([at(1, -1, 9)], end, 1)[47]).toBeNull();
  });

  it("give the pages of the asked statuses together", () => {
    const points = [null, [1, 2, 3], [4, 5, 6]];
    expect(seriesOf(points, [1])).toEqual([null, 2, 5]);
    expect(seriesOf(points, [0, 2])).toEqual([null, 4, 10]);
    expect(seriesOf(points, [])).toEqual([null, 0, 0]);
  });
});
