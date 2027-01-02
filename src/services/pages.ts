/** Reading pages and changing their status. Claiming and releasing pages are in work.ts. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import type { Actor, Attrs, AttrQuery, Page, Ref } from "../core/types.js";
import type { Db } from "../db/contract.js";
import { findProject } from "./access.js";
import { type AttrRow, pickAttrs } from "./attrs.js";
import { findChapter, multirange, statusPosition } from "./common.js";
import type { ListPages, SetStatus } from "./contract.js";
import { sessionOf, type SessionRow } from "./session.js";
import { recordTrend } from "./trend.js";
import { expireBatches } from "./work.js";

const WindowSchema = z.object({
  limit: z.number().int().min(1).max(5000).default(500),
  offset: z.number().int().min(0).default(0),
});

/** The WHERE clause for pages of a ref. Aliases: c = chapters, p = pages. */
function refFilter(projectId: number, ref: Ref): { where: string[]; params: unknown[] } {
  const params: unknown[] = [projectId];
  const where = ["c.project_id = $1"];
  if ("chapter" in ref) {
    params.push(ref.chapter);
    where.push(`c.key = $${String(params.length)}`);
  }
  if ("ranges" in ref) {
    params.push(multirange(ref.ranges));
    where.push(`p.number <@ $${String(params.length)}::int4multirange`);
  }
  return { where, params };
}

interface PageRow extends SessionRow {
  chapter: string;
  chapter_id: number;
  number: number;
  status: string;
  batch_id: number | null;
}

function toPage(row: PageRow, attrs: Attrs | undefined): Page {
  const page: Page = { chapter: row.chapter, number: row.number, status: row.status, busy: row.batch_id !== null };
  if (row.batch_id !== null) page.session = sessionOf(row);
  if (attrs !== undefined) page.attrs = attrs;
  return page;
}

function pageKey(chapterId: number, number: number): string {
  return `${String(chapterId)}:${String(number)}`;
}

/** The attributes of each listed page that the query asks for; "none" or no query means none are loaded. */
async function pageAttrs(
  db: Db,
  projectId: number,
  rows: readonly PageRow[],
  query: AttrQuery,
): Promise<Map<string, Attrs>> {
  const found = await db.query<{ chapter_id: number; page: number; name: string; value: string }>(
    `select a.chapter_id, a.page, a.name, a.value
     from attributes a
     where a.project_id = $1 and a.page is not null
       and (a.chapter_id, a.page) in (select t.c, t.p from unnest($2::bigint[], $3::int[]) as t(c, p))
       and ($4::text[] is null or a.name = any($4::text[]))
     order by a.name collate "C"`,
    [
      projectId,
      rows.map((row) => row.chapter_id),
      rows.map((row) => row.number),
      Array.isArray(query) ? query : null,
    ],
  );
  const byPage = new Map<string, AttrRow[]>();
  for (const row of found) {
    const key = pageKey(row.chapter_id, row.page);
    const list = byPage.get(key);
    if (list === undefined) {
      byPage.set(key, [row]);
    } else {
      list.push(row);
    }
  }
  const result = new Map<string, Attrs>();
  for (const row of rows) {
    const key = pageKey(row.chapter_id, row.number);
    result.set(key, pickAttrs(byPage.get(key) ?? [], query));
  }
  return result;
}

export const listPages: ListPages = async (db, actor, query) => {
  const window = WindowSchema.safeParse({ limit: query.limit, offset: query.offset });
  if (!window.success) throw new HiveError("invalid", window.error.issues[0]?.message ?? "bad limit or offset");

  const project = await findProject(db, actor, query.ref.project);
  if ("chapter" in query.ref) await findChapter(db, project.id, query.ref.chapter);
  await expireBatches(db);

  const { where, params } = refFilter(project.id, query.ref);
  if (query.status !== undefined) {
    params.push(await statusPosition(db, project.id, query.status));
    where.push(`p.status = $${String(params.length)}`);
  }
  if (query.minPriority !== undefined) {
    params.push(query.minPriority);
    where.push(`c.priority >= $${String(params.length)}`);
  }
  params.push(window.data.limit, window.data.offset);
  const n = params.length;

  const rows = await db.query<PageRow>(
    `select c.key as chapter, c.id as chapter_id, p.number, s.name as status, p.batch_id,
            b.session_name, b.harness, b.version, b.session_attrs
     from pages p
     join chapters c on c.id = p.chapter_id
     join statuses s on s.project_id = c.project_id and s.position = p.status
     left join batches b on b.id = p.batch_id
     where ${where.join(" and ")}
     order by c.key, p.number
     limit $${String(n - 1)} offset $${String(n)}`,
    params,
  );
  const attrsByPage =
    query.attrs === undefined || query.attrs === "none" || rows.length === 0
      ? new Map<string, Attrs>()
      : await pageAttrs(db, project.id, rows, query.attrs);
  return rows.map((row) => toPage(row, attrsByPage.get(pageKey(row.chapter_id, row.number))));
};

/** Sets the status and names the chapters where a page changed, which the caller records with recordTrend. */
export async function changeStatus(
  db: Db,
  actor: Actor,
  ref: Ref,
  status: string,
): Promise<{ pages: number; chapters: number[] }> {
  const project = await findProject(db, actor, ref.project);
  if ("chapter" in ref) await findChapter(db, project.id, ref.chapter);
  const position = await statusPosition(db, project.id, status);
  await expireBatches(db);

  const { where, params } = refFilter(project.id, ref);
  params.push(position);
  const n = params.length;
  const changed = await db.query<{ chapter_id: number }>(
    `update pages p set status = $${String(n)}
     from chapters c
     where c.id = p.chapter_id and ${where.join(" and ")} and p.status <> $${String(n)}
     returning p.chapter_id`,
    params,
  );
  return { pages: changed.length, chapters: [...new Set(changed.map((row) => row.chapter_id))] };
}

export const setStatus: SetStatus = async (db, actor, ref, status) =>
  db.tx(async (tx) => {
    const changed = await changeStatus(tx, actor, ref, status);
    await recordTrend(tx, changed.chapters);
    return changed.pages;
  });
