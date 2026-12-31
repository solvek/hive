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

/** Adds up page counts. The statuses default to those of the first part, in its order; a status with no pages totals 0. */
export function sumCounts(parts: readonly Counts[], statuses: readonly string[] = parts[0]?.byStatus.map((status) => status.name) ?? []): Counts {
  const pages = new Map<string, number>();
  for (const part of parts) {
    for (const status of part.byStatus) pages.set(status.name, (pages.get(status.name) ?? 0) + status.pages);
  }
  return {
    total: parts.reduce((sum, part) => sum + part.total, 0),
    busy: parts.reduce((sum, part) => sum + part.busy, 0),
    byStatus: statuses.map((name) => ({ name, pages: pages.get(name) ?? 0 })),
  };
}
