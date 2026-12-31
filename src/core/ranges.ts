/** A closed range of page numbers. */
export interface Range {
  from: number;
  to: number;
}

const PART = /^(\d+)(?:-(\d+))?$/;

/** Parses "4, 10-25, 64" into sorted ranges; overlapping and adjacent ranges are merged. */
export function parseRanges(text: string): Range[] {
  const ranges = text.split(",").map((part) => {
    const match = PART.exec(part.trim());
    const from = Number(match?.[1]);
    const to = Number(match?.[2] ?? match?.[1]);
    if (!match || from < 1 || to < from || !Number.isSafeInteger(to)) {
      throw new RangeError(`Bad page range: "${part.trim()}"`);
    }
    return { from, to };
  });
  return mergeRanges(ranges);
}

/** Sorts ranges and merges the ones that overlap or touch. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const merged: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && range.from <= last.to + 1) last.to = Math.max(last.to, range.to);
    else merged.push({ ...range });
  }
  return merged;
}

/** The inverse of parseRanges, in the compact form agents read: "4,10-25,64". */
export function formatRanges(ranges: readonly Range[]): string {
  return ranges.map((r) => (r.from === r.to ? String(r.from) : `${String(r.from)}-${String(r.to)}`)).join(",");
}

/** The number of pages in the ranges, each counted as written: merge them first when they may overlap. */
export function pageTotal(ranges: readonly Range[]): number {
  return ranges.reduce((sum, range) => sum + range.to - range.from + 1, 0);
}
