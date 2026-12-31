/** Reading and writing attributes of a project, a chapter or pages. Every call goes through findProject. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import type { Range } from "../core/ranges.js";
import type { Actor, Attrs, AttrQuery, Ref } from "../core/types.js";
import type { Db } from "../db/contract.js";
import { findProject } from "./access.js";
import type { GetAttrs, SetAttrs } from "./contract.js";

const MAX_PAGES = 5000;

const NameSchema = z.string().min(1).max(200);
const QuerySchema = z.union([z.literal("none"), z.literal("*"), z.literal("?"), z.array(NameSchema)]);
const ChangesSchema = z.record(NameSchema, z.string().nullable());

/** Where attributes live: the project (chapter null), a chapter (page null) or the listed pages. */
interface Target {
  projectId: number;
  chapterId: number | null;
  pages: (number | null)[]; // [null] for the project or the chapter itself
}

export interface AttrRow {
  name: string;
  value: string;
}

/** The attributes an AttrQuery asks for: "none" nothing, "*" names with values, "?" names with null, a list only those names. */
export function pickAttrs(rows: readonly AttrRow[], query: AttrQuery): Attrs {
  const only = Array.isArray(query) ? new Set(query) : null;
  const attrs: Attrs = {};
  for (const row of rows) {
    if (only !== null && !only.has(row.name)) continue;
    attrs[row.name] = query === "?" ? null : row.value;
  }
  return attrs;
}

function parseOrInvalid<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue === undefined ? "" : issue.path.map(String).join(".");
    throw new HiveError("invalid", `${what} ${where}: ${issue?.message ?? "invalid"}`.trim());
  }
  return result.data;
}

function pageTotal(ranges: readonly Range[]): number {
  return ranges.reduce((sum, range) => sum + range.to - range.from + 1, 0);
}

/** The page numbers of the ranges, sorted and without repeats. Refuses more than MAX_PAGES. */
function pageNumbers(ranges: readonly Range[]): number[] {
  const total = pageTotal(ranges);
  if (total > MAX_PAGES) {
    throw new HiveError("invalid", `A ref may hold at most ${String(MAX_PAGES)} pages, this one holds ${String(total)}`);
  }
  const numbers = new Set<number>();
  for (const range of ranges) {
    for (let n = range.from; n <= range.to; n++) numbers.add(n);
  }
  return [...numbers].sort((a, b) => a - b);
}

async function chapterId(db: Db, projectId: number, key: string): Promise<number> {
  const rows = await db.query<{ id: number }>("select id from chapters where project_id = $1 and key = $2", [
    projectId,
    key,
  ]);
  const id = rows[0]?.id;
  if (id === undefined) throw new HiveError("not_found", `Chapter "${key}" not found`);
  return id;
}

/** Every page must exist: an unknown page is "not_found", and then nothing is written. */
async function ensurePages(db: Db, chapter: number, numbers: number[]): Promise<void> {
  const found = await db.query<{ number: number }>(
    "select number from pages where chapter_id = $1 and number = any($2::int[])",
    [chapter, numbers],
  );
  const known = new Set(found.map((row) => row.number));
  const missing = numbers.find((n) => !known.has(n));
  if (missing !== undefined) throw new HiveError("not_found", `Page ${String(missing)} not found`);
}

async function resolveTarget(db: Db, actor: Actor, ref: Ref): Promise<Target> {
  const access = await findProject(db, actor, ref.project);
  if (!("chapter" in ref)) return { projectId: access.id, chapterId: null, pages: [null] };

  const chapter = await chapterId(db, access.id, ref.chapter);
  if (!("ranges" in ref)) return { projectId: access.id, chapterId: chapter, pages: [null] };

  const numbers = pageNumbers(ref.ranges);
  await ensurePages(db, chapter, numbers);
  return { projectId: access.id, chapterId: chapter, pages: numbers };
}

export const getAttrs: GetAttrs = async (db, actor, ref, query) => {
  const wanted: AttrQuery = parseOrInvalid(QuerySchema, query, "Attribute query");
  if ("ranges" in ref && pageTotal(ref.ranges) !== 1) {
    throw new HiveError("invalid", "Reading attributes takes exactly one page");
  }
  const target = await resolveTarget(db, actor, ref);
  if (wanted === "none") return {};

  const rows = await db.query<AttrRow>(
    `select name, value from attributes
     where project_id = $1 and chapter_id is not distinct from $2 and page is not distinct from $3
     order by name collate "C"`,
    [target.projectId, target.chapterId, target.pages[0] ?? null],
  );
  return pickAttrs(rows, wanted);
};

export const setAttrs: SetAttrs = async (db, actor, ref, attrs) => {
  const changes = parseOrInvalid(ChangesSchema, attrs, "Attributes");
  const removed = Object.keys(changes).filter((name) => changes[name] === null);
  const written = Object.keys(changes).filter((name) => changes[name] !== null);

  await db.tx(async (tx) => {
    const target = await resolveTarget(tx, actor, ref);
    if (removed.length > 0) {
      await tx.query(
        `delete from attributes a
         where a.project_id = $1 and a.chapter_id is not distinct from $2
           and a.name = any($3::text[])
           and exists (select 1 from unnest($4::int[]) as p(page) where p.page is not distinct from a.page)`,
        [target.projectId, target.chapterId, removed, target.pages],
      );
    }
    if (written.length > 0) {
      await tx.query(
        `insert into attributes (project_id, chapter_id, page, name, value)
         select $1, $2, pg.page, nv.name, nv.value
         from unnest($3::int[]) as pg(page)
         cross join unnest($4::text[], $5::text[]) as nv(name, value)
         on conflict (project_id, chapter_id, page, name) do update set value = excluded.value`,
        [
          target.projectId,
          target.chapterId,
          target.pages,
          written,
          written.map((name) => changes[name] ?? ""),
        ],
      );
    }
  });
};
