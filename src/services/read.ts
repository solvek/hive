/** Reading projects and chapters with their counts and attributes. Every read starts with expiring batches. */
import { HiveError } from "../core/errors.js";
import { sumCounts } from "../core/progress.js";
import type {
  AttrQuery,
  Attrs,
  ChapterSummary,
  Counts,
  Priority,
  ProjectSummary,
} from "../core/types.js";
import type { Db } from "../db/contract.js";
import { findProject } from "./access.js";
import { pickAttrs } from "./attrs.js";
import { statusPosition } from "./common.js";
import type { CountProjects, GetProject, ListChapters, ListProjects, ReadOptions } from "./contract.js";
import { expireBatches } from "./work.js";

interface ProjectRow {
  id: number;
  key: string;
  name: string;
  owner_id: string;
  paused: boolean;
  priority: number;
}

interface ChapterRow {
  id: number;
  project_id: number;
  key: string;
  name: string;
  priority: number;
  page_count: number;
}

interface StatusRow {
  project_id: number;
  position: number;
  name: string;
  final: boolean;
}

/** Pages of one chapter in one status; busy counts those that belong to a batch. */
interface CellRow {
  project_id: number;
  id: number; // chapter id
  status: number; // position of the status in its project
  total: number;
  busy: number;
}

interface AttrRow {
  project_id: number;
  chapter_id: number | null; // null: attribute of the project
  name: string;
  value: string;
}

interface StatusName {
  position: number;
  name: string;
  final: boolean;
}

interface CountData {
  statuses: Map<number, StatusName[]>; // by project id, in order
  byProject: Map<number, CellRow[]>;
  byChapter: Map<number, CellRow[]>;
}

const PROJECT_SELECT = `
  select p.id, p.key, p.name, p.owner_id, p.paused,
    coalesce((select max(c.priority) from chapters c where c.project_id = p.id), 1) as priority
  from projects p`;

function toPriority(value: number): Priority {
  if (value === 0 || value === 1 || value === 2) return value;
  throw new Error(`Priority ${String(value)} is outside 0..2`);
}

function group<T>(items: readonly T[], keyOf: (item: T) => number | null): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const list = groups.get(key);
    if (list === undefined) {
      groups.set(key, [item]);
    } else {
      list.push(item);
    }
  }
  return groups;
}

/** chapterId: count only the pages of that chapter. */
async function loadCounts(db: Db, projectIds: number[], chapterId?: number): Promise<CountData> {
  const statusRows = await db.query<StatusRow>(
    "select project_id, position, name, final from statuses where project_id = any($1) order by project_id, position",
    [projectIds],
  );
  const cells = await db.query<CellRow>(
    `select c.project_id, c.id, p.status, count(*)::int total, count(p.batch_id)::int busy
     from chapters c join pages p on p.chapter_id = c.id
     where c.project_id = any($1) and ($2::bigint is null or c.id = $2)
     group by 1, 2, 3`,
    [projectIds, chapterId ?? null],
  );
  return {
    statuses: group(statusRows, (row) => row.project_id),
    byProject: group(cells, (cell) => cell.project_id),
    byChapter: group(cells, (cell) => cell.id),
  };
}

/** Totals of the given cells; byStatus lists every status of the project, also those with 0 pages. */
function countsOf(statuses: StatusName[], cells: CellRow[]): Counts {
  const names = new Map(statuses.map((status) => [status.position, status.name]));
  const parts = cells.map((cell) => ({
    total: cell.total,
    busy: cell.busy,
    byStatus: [{ name: names.get(cell.status) ?? "", pages: cell.total, final: false }],
  }));
  return sumCounts(parts, statuses);
}

/** Attributes of the projects and their chapters; with chapterId, only those of that chapter. */
async function loadAttrs(db: Db, projectIds: number[], chapterId?: number): Promise<AttrRow[]> {
  return db.query<AttrRow>(
    `select project_id, chapter_id, name, value from attributes
     where project_id = any($1) and page is null and ($2::bigint is null or chapter_id = $2)
     order by name collate "C"`,
    [projectIds, chapterId ?? null],
  );
}

/** Absent when no attributes were asked for. */
function attrsOf(rows: AttrRow[], query: AttrQuery | undefined): Attrs | undefined {
  if (query === undefined || query === "none") return undefined;
  return pickAttrs(rows, query);
}

function wantsAttrs(options: ReadOptions): boolean {
  return options.attrs !== undefined && options.attrs !== "none";
}

/** Summaries of the given project rows, ordered as they are given. */
async function summarize(
  db: Db,
  rows: ProjectRow[],
  options: ReadOptions,
): Promise<ProjectSummary[]> {
  const ids = rows.map((row) => row.id);
  const counts = options.counts === true ? await loadCounts(db, ids) : undefined;
  const attrRows = wantsAttrs(options) ? await loadAttrs(db, ids) : [];
  const projectAttrs = group(attrRows, (row) => (row.chapter_id === null ? row.project_id : null));

  return rows.map((row) => {
    const summary: ProjectSummary = {
      key: row.key,
      name: row.name,
      ownerId: row.owner_id,
      paused: row.paused,
      priority: toPriority(row.priority),
    };
    if (counts !== undefined) {
      summary.counts = countsOf(
        counts.statuses.get(row.id) ?? [],
        counts.byProject.get(row.id) ?? [],
      );
    }
    const attrs = attrsOf(projectAttrs.get(row.id) ?? [], options.attrs);
    if (attrs !== undefined) summary.attrs = attrs;
    return summary;
  });
}

export const listProjects: ListProjects = async (db, actor, options) => {
  const ownerId = options.ownerId ?? actor.userId;
  if (ownerId !== actor.userId && !actor.isAdmin) {
    throw new HiveError("forbidden", "Only an admin may list the projects of another user");
  }
  await expireBatches(db);
  const rows = await db.query<ProjectRow>(`${PROJECT_SELECT} where p.owner_id = $1 order by p.key`, [
    ownerId,
  ]);
  return summarize(db, rows, options);
};

export const countProjects: CountProjects = async (db, actor) => {
  if (!actor.isAdmin) {
    throw new HiveError("forbidden", "Only an admin may count the projects of every user");
  }
  const rows = await db.query<{ owner_id: string; projects: number }>(
    "select owner_id, count(*)::int projects from projects group by owner_id",
  );
  return new Map(rows.map((row) => [row.owner_id, row.projects]));
};

export const getProject: GetProject = async (db, actor, project, options) => {
  await expireBatches(db);
  const access = await findProject(db, actor, project);
  const rows = await db.query<ProjectRow>(`${PROJECT_SELECT} where p.id = $1`, [access.id]);
  const summary = (await summarize(db, rows, options))[0];
  if (summary === undefined) throw new Error(`Project "${project}" vanished while reading it`);
  return summary;
};

export const listChapters: ListChapters = async (db, actor, project, options) => {
  await expireBatches(db);
  const access = await findProject(db, actor, project);
  const status = options.status === undefined ? null : await statusPosition(db, access.id, options.status);
  const chapters = await db.query<ChapterRow>(
    `select id, project_id, key, name, priority, page_count from chapters c
     where project_id = $1 and ($2::text is null or key = $2)
       and ($3::smallint is null or exists (select 1 from pages p where p.chapter_id = c.id and p.status = $3))
     order by key`,
    [access.id, options.chapter ?? null, status],
  );
  // With a chapter named, counts and attributes are read for it alone.
  const only = options.chapter === undefined ? undefined : chapters[0];
  if (options.chapter !== undefined && only === undefined) return [];
  const counts = options.counts === true ? await loadCounts(db, [access.id], only?.id) : undefined;
  const attrRows = wantsAttrs(options) ? await loadAttrs(db, [access.id], only?.id) : [];
  const chapterAttrs = group(attrRows, (row) => row.chapter_id);

  return chapters.map((chapter) => {
    const summary: ChapterSummary = {
      key: chapter.key,
      name: chapter.name,
      priority: toPriority(chapter.priority),
      pageCount: chapter.page_count,
    };
    if (counts !== undefined) {
      summary.counts = countsOf(
        counts.statuses.get(access.id) ?? [],
        counts.byChapter.get(chapter.id) ?? [],
      );
    }
    const attrs = attrsOf(chapterAttrs.get(chapter.id) ?? [], options.attrs);
    if (attrs !== undefined) summary.attrs = attrs;
    return summary;
  });
};
