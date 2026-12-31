/** The compact plain text that agents read. Every tool builds its answer from these pieces. */
import { formatRanges } from "../core/ranges.js";
import type { Attrs, ChapterSummary, Counts, Page, Priority, ProjectSummary } from "../core/types.js";

/** Names and values are user data: quoted and escaped when they could be read as something else. */
export function word(text: string): string {
  return /^[^\s"=]+$/.test(text) ? text : JSON.stringify(text);
}

/**
 * "todo:2 done:1 (2 busy)", the statuses of the project in its order. Statuses without pages are left
 * out, unless all are asked for; then final ones are marked, as "done*:1".
 */
export function formatCounts(counts: Counts, all = false): string {
  const parts = counts.byStatus
    .filter((status) => all || status.pages > 0)
    .map((status) => `${word(status.name)}${all && status.final ? "*" : ""}:${String(status.pages)}`);
  if (counts.busy > 0) parts.push(`(${String(counts.busy)} busy)`);
  return parts.join(" ");
}

/** "a=1 b=\"two words\"", or only the names when they were asked without values. */
export function formatAttrs(attrs: Attrs): string {
  return Object.entries(attrs)
    .map(([name, value]) => (value === null ? word(name) : `${word(name)}=${word(value)}`))
    .join(" ");
}

function join(parts: (string | undefined)[]): string {
  return parts.filter((part) => part !== undefined && part !== "").join(" ");
}

/** Normal priority, the usual one, is not printed. */
function priorityWord(priority: Priority): string | undefined {
  if (priority === 1) return undefined;
  return priority === 0 ? "low" : "high";
}

/** allStatuses: the line of a single project, which names every status. */
export function formatProject(project: ProjectSummary, allStatuses = false): string {
  return join([
    project.key,
    word(project.name),
    priorityWord(project.priority),
    project.paused ? "paused" : undefined,
    project.counts && join([`${String(project.counts.total)}p`, formatCounts(project.counts, allStatuses)]),
    project.attrs && formatAttrs(project.attrs),
  ]);
}

/** A chapter is named by its reference; a name equal to the key is not repeated. */
export function formatChapter(project: string, chapter: ChapterSummary): string {
  return join([
    `${project}-${chapter.key}`,
    chapter.name === chapter.key ? undefined : word(chapter.name),
    priorityWord(chapter.priority),
    `${String(chapter.pageCount)}p`,
    chapter.counts && formatCounts(chapter.counts),
    chapter.attrs && formatAttrs(chapter.attrs),
  ]);
}

/**
 * Pages of one chapter as runs: consecutive numbers with the same status, busy mark and
 * attributes share a line, such as "81-100 new busy".
 */
export function formatRuns(pages: readonly Page[]): string {
  const runs: { from: number; to: number; state: string }[] = [];
  for (const page of [...pages].sort((a, b) => a.number - b.number)) {
    const state = join([
      word(page.status),
      page.busy ? "busy" : undefined,
      page.attrs && formatAttrs(page.attrs),
    ]);
    const last = runs.at(-1);
    if (last?.state === state && last.to + 1 === page.number) last.to = page.number;
    else runs.push({ from: page.number, to: page.number, state });
  }
  return runs.map((run) => `${formatRanges([run])} ${run.state}`).join("\n");
}
