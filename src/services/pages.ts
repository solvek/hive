/** Reading pages and changing their status. Claiming and releasing pages are in claim.ts. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { mergeRanges, type Range } from "../core/ranges.js";
import type { Page, Ref, SessionInfo } from "../core/types.js";
import type { Db } from "../db/contract.js";
import { findProject } from "./access.js";
import type { ListPages, SetStatus } from "./contract.js";
import { expireBatches } from "./work.js";

const WindowSchema = z.object({
  limit: z.number().int().min(1).max(5000).default(500),
  offset: z.number().int().min(0).default(0),
});

const SessionAttrsSchema = z.record(z.string(), z.string());

/** "{[1,4],[10,25]}": the int4multirange text that `number <@ ...` reads. */
function multirange(ranges: readonly Range[]): string {
  return `{${mergeRanges(ranges).map((r) => `[${String(r.from)},${String(r.to)}]`).join(",")}}`;
}

async function statusPosition(db: Db, projectId: number, name: string): Promise<number> {
  const rows = await db.query<{ position: number }>(
    "select position from statuses where project_id = $1 and name = $2",
    [projectId, name],
  );
  const row = rows[0];
  if (row === undefined) throw new HiveError("invalid", `Unknown status "${name}"`);
  return row.position;
}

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

interface PageRow {
  chapter: string;
  number: number;
  status: string;
  batch_id: number | null;
  session_name: string | null;
  harness: string | null;
  version: string | null;
  session_attrs: unknown;
}

function sessionOf(row: PageRow): SessionInfo {
  return {
    name: row.session_name ?? "",
    harness: row.harness ?? "",
    version: row.version ?? "",
    attrs: SessionAttrsSchema.parse(row.session_attrs),
  };
}

function toPage(row: PageRow): Page {
  const page: Page = { chapter: row.chapter, number: row.number, status: row.status, busy: row.batch_id !== null };
  if (row.batch_id !== null) page.session = sessionOf(row);
  return page;
}

export const listPages: ListPages = async (db, actor, query) => {
  const window = WindowSchema.safeParse({ limit: query.limit, offset: query.offset });
  if (!window.success) throw new HiveError("invalid", window.error.issues[0]?.message ?? "bad limit or offset");

  const project = await findProject(db, actor, query.ref.project);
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
    `select c.key as chapter, p.number, s.name as status, p.batch_id,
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
  return rows.map(toPage);
};

export const setStatus: SetStatus = async (db, actor, ref, status) => {
  const project = await findProject(db, actor, ref.project);
  const position = await statusPosition(db, project.id, status);
  await expireBatches(db);

  const { where, params } = refFilter(project.id, ref);
  params.push(position);
  const n = params.length;
  const changed = await db.query<{ number: number }>(
    `update pages p set status = $${String(n)}
     from chapters c
     where c.id = p.chapter_id and ${where.join(" and ")} and p.status <> $${String(n)}
     returning p.number`,
    params,
  );
  return changed.length;
};
