import { z } from "zod";
import { HiveError } from "../../core/errors.js";
import { parseRef } from "../../core/refs.js";
import type { Actor, Counts, Page, Priority, Ref } from "../../core/types.js";
import type { Db } from "../../db/contract.js";
import type { PageQuery } from "../../services/contract.js";
import { listPages } from "../../services/pages.js";
import { listChapters } from "../../services/read.js";
import type { ToolDef } from "../contract.js";
import { formatCounts, formatRuns } from "../format.js";

const PRIORITY: Record<"low" | "normal" | "high", Priority> = { low: 0, normal: 1, high: 2 };

const input = z.object({
  ref: z.string().describe('"proj-ch", "proj-ch-4,10-25" or "proj" for all chapters of a project'),
  status: z.string().optional().describe("only pages in this status"),
  min_priority: z
    .enum(["low", "normal", "high"])
    .optional()
    .describe("only chapters of this priority or higher"),
  attrs: z
    .union([z.literal("*"), z.literal("?"), z.array(z.string())])
    .optional()
    .describe('attribute names, "*" for all with values, "?" for names only'),
  counts: z.boolean().optional().describe("first line: pages and pages per status of the chapter or project"),
  limit: z.number().int().min(1).max(5000).optional().describe("at most this many pages; 500 by default"),
});

/** Sums the counts of several chapters; the statuses keep the order of the project. */
function sumCounts(parts: readonly Counts[]): Counts {
  const byStatus = new Map<string, number>();
  for (const part of parts) {
    for (const status of part.byStatus) byStatus.set(status.name, (byStatus.get(status.name) ?? 0) + status.pages);
  }
  return {
    total: parts.reduce((sum, part) => sum + part.total, 0),
    busy: parts.reduce((sum, part) => sum + part.busy, 0),
    byStatus: [...byStatus].map(([name, pages]) => ({ name, pages })),
  };
}

/** The chapters the ref names must exist; counts describe them, or the whole project. */
async function scopeLine(db: Db, actor: Actor, target: Ref, counts: boolean): Promise<string | undefined> {
  const scope = await listChapters(db, actor, target.project, {
    counts,
    ...("chapter" in target ? { chapter: target.chapter } : {}),
  });
  if ("chapter" in target && scope.length === 0) {
    throw new HiveError("not_found", `Chapter "${target.project}-${target.chapter}" not found`);
  }
  if (!counts) return undefined;
  const total = sumCounts(scope.flatMap((chapter) => (chapter.counts ? [chapter.counts] : [])));
  const name = "chapter" in target ? `${target.project}-${target.chapter}` : target.project;
  return `${name} ${String(total.total)}p ${formatCounts(total)}`;
}

/** Runs of each chapter; a project ref names the chapter in front of every run. */
function runLines(target: Ref, pages: readonly Page[]): string[] {
  const byChapter = new Map<string, Page[]>();
  for (const page of pages) {
    const list = byChapter.get(page.chapter);
    if (list === undefined) byChapter.set(page.chapter, [page]);
    else list.push(page);
  }
  return [...byChapter].flatMap(([chapter, list]) =>
    formatRuns(list)
      .split("\n")
      .map((line) => ("chapter" in target ? line : `${target.project}-${chapter}-${line}`)),
  );
}

const DEFAULT_LIMIT = 500;

/**
 * Whether pages follow the ones read: only a full answer can leave some out, and then one page
 * at the next position tells. The service caps a limit at 5000, so the next page is asked for apart.
 */
async function pagesLeft(db: Db, actor: Actor, query: PageQuery, read: number, limit: number): Promise<boolean> {
  if (read < limit) return false;
  const next = await listPages(db, actor, { ...query, limit: 1, offset: limit });
  return next.length > 0;
}

export const pages: ToolDef<typeof input.shape> = {
  name: "pages",
  description: "Lists the pages of a chapter, a range or a project: consecutive pages with equal state form one line.",
  input,
  run: async ({ ref, status, min_priority, attrs, counts, limit }, { db, actor }) => {
    const target = parseRef(ref);
    const wanted = limit ?? DEFAULT_LIMIT;
    const query: PageQuery = { ref: target, limit: wanted };
    if (status !== undefined) query.status = status;
    if (min_priority !== undefined) query.minPriority = PRIORITY[min_priority];
    if (attrs !== undefined) query.attrs = attrs;

    const header = await scopeLine(db, actor, target, counts === true);
    const read = await listPages(db, actor, query);
    const lines = runLines(target, read);
    const more = (await pagesLeft(db, actor, query, read.length, wanted)) ? [`more: from ${String(wanted + 1)}`] : [];
    return [header, ...(lines.length > 0 ? lines : ["no pages"]), ...more]
      .filter((line) => line !== undefined)
      .join("\n");
  },
};
