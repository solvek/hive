import type { Counts } from "./types.js";

export interface StatusProgress {
  name: string;
  pages: number;
  percent: number;
}

export interface Progress {
  total: number;
  busy: number;
  busyPercent: number;
  byStatus: StatusProgress[];
  done: number; // pages in the last status
  donePercent: number;
}

/** Whole percent of part in total, rounded down; 0 when total is 0. */
function percent(part: number, total: number): number {
  return total === 0 ? 0 : Math.floor((100 * part) / total);
}

/** Turns page counts into percentages; "done" is the last status of the project. */
export function progress(counts: Counts): Progress {
  const { total, busy, byStatus } = counts;
  const done = byStatus.at(-1)?.pages ?? 0;
  return {
    total,
    busy,
    busyPercent: percent(busy, total),
    byStatus: byStatus.map((status) => ({
      name: status.name,
      pages: status.pages,
      percent: percent(status.pages, total),
    })),
    done,
    donePercent: percent(done, total),
  };
}
