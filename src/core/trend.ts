/** The half hours of the last day, filled from the records of the ones in which something changed. */

export const SLOT_MS = 30 * 60 * 1000;
/** Half hours of a day. */
export const SLOTS = 48;

/** The pages of one chapter by status position, as they were at the end of the half hour of slot. */
export interface Snapshot {
  chapter: number;
  slot: Date;
  counts: readonly number[];
}

/**
 * For each half hour of the day that ends with the one starting at end, oldest first: the pages by
 * status, added up over the chapters. A chapter keeps its last record until the next one and counts
 * nothing before its first. Null: nothing is recorded yet.
 */
export function slotTotals(snapshots: readonly Snapshot[], end: Date, statuses: number): (number[] | null)[] {
  const ordered = [...snapshots].sort((a, b) => a.slot.getTime() - b.slot.getTime());
  const current = new Map<number, readonly number[]>();
  const totals = new Array<number>(statuses).fill(0);
  let next = 0;
  return Array.from({ length: SLOTS }, (_, index) => {
    const slot = end.getTime() - (SLOTS - 1 - index) * SLOT_MS;
    for (let row = ordered[next]; row !== undefined && row.slot.getTime() <= slot; row = ordered[++next]) {
      const before = current.get(row.chapter);
      for (let status = 0; status < statuses; status++) {
        totals[status] = (totals[status] ?? 0) - (before?.[status] ?? 0) + (row.counts[status] ?? 0);
      }
      current.set(row.chapter, row.counts);
    }
    return current.size === 0 ? null : [...totals];
  });
}

/** One line of a chart: in each half hour, the pages in the statuses of the given positions together. */
export function seriesOf(points: readonly (readonly number[] | null)[], positions: readonly number[]): (number | null)[] {
  return points.map((counts) =>
    counts === null ? null : positions.reduce((sum, position) => sum + (counts[position] ?? 0), 0),
  );
}
