/** Taking pages into work: claim, keep, release and the expiry of batches. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { formatRanges, mergeRanges, type Range } from "../core/ranges.js";
import { formatRef, parseRef } from "../core/refs.js";
import type { Actor, Ref } from "../core/types.js";
import type { Db } from "../db/contract.js";
import { findProject } from "./access.js";
import type {
  Claim,
  Claimed,
  ClaimRequest,
  ExpireBatches,
  Keep,
  Release,
} from "./contract.js";

const DEFAULT_SIZE = 10;
const MAX_PAGE = 100000;
/** The index on batches.ref cannot hold much more, so a very fragmented claim takes fewer pages. */
const MAX_REF = 2000;

const PageSchema = z.number().int().min(1).max(MAX_PAGE);
const RangesSchema = z
  .array(
    z
      .object({ from: PageSchema, to: PageSchema })
      .refine(
        (range) => range.from <= range.to,
        "a range ends before it starts",
      ),
  )
  .min(1);

const SessionSchema = z.object({
  name: z.string(),
  harness: z.string(),
  version: z.string(),
  attrs: z.record(z.string(), z.string()),
});

const ClaimSchema = z.object({
  size: PageSchema.optional(),
  ranges: RangesSchema.optional(),
  minPriority: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  session: SessionSchema,
});

const UpdatesSchema = z.array(
  z.object({
    ranges: RangesSchema,
    status: z.string().optional(),
    attrs: z.record(z.string().min(1), z.string().nullable()).optional(),
  }),
);

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue === undefined ? "" : issue.path.map(String).join(".");
    throw new HiveError(
      "invalid",
      `${where}: ${issue?.message ?? "invalid input"}`,
    );
  }
  return result.data;
}

/** The ranges as one int4multirange parameter, such as "{[1,4],[10,25]}". */
function multirange(ranges: readonly Range[]): string {
  return `{${ranges.map((r) => `[${String(r.from)},${String(r.to)}]`).join(",")}}`;
}

async function statusPosition(
  db: Db,
  projectId: number,
  name: string,
): Promise<number> {
  const rows = await db.query<{ position: number }>(
    "select position from statuses where project_id = $1 and name = $2",
    [projectId, name],
  );
  const position = rows[0]?.position;
  if (position === undefined)
    throw new HiveError("invalid", `Unknown status "${name}"`);
  return position;
}

export const expireBatches: ExpireBatches = async (db) => {
  await db.query("delete from batches where expires_at < now()");
};

interface ChapterRow {
  id: number;
  key: string;
  priority: number;
}

/** The chapters a claim may take pages from, in the order to try them. */
async function candidates(
  db: Db,
  projectId: number,
  ref: Ref,
  minPriority: number,
): Promise<ChapterRow[]> {
  const only = "chapter" in ref ? ref.chapter : null;
  const rows = await db.query<ChapterRow>(
    `select id, key, priority from chapters
     where project_id = $1 and ($2::text is null or key = $2)
     order by priority desc, key collate "C"`,
    [projectId, only],
  );
  if (only !== null && rows.length === 0) {
    throw new HiveError("not_found", `Chapter "${only}" not found`);
  }
  return rows.filter((row) => row.priority >= minPriority);
}

/** The leading ranges whose batch ref still fits into MAX_REF characters. */
function fitting(
  project: string,
  chapter: string,
  ranges: readonly Range[],
): Range[] {
  let length = formatRef({ project, chapter }).length;
  const kept: Range[] = [];
  for (const range of ranges) {
    // Each range adds its text and one dash or comma.
    length += formatRanges([range]).length + 1;
    if (length > MAX_REF) break;
    kept.push(range);
  }
  return kept;
}

interface Wanted {
  project: string;
  userId: string;
  ranges: string | null;
  status: number | null;
  limit: number | null;
  session: ClaimRequest["session"];
}

/** A batch of free pages of one chapter, or null without leaving a trace. */
async function claimChapter(
  db: Db,
  chapter: ChapterRow,
  wanted: Wanted,
): Promise<Claimed | null> {
  const { session } = wanted;
  const inserted = await db.query<{ id: number; expires_at: Date }>(
    `insert into batches (chapter_id, user_id, ref, session_name, harness, version, session_attrs, expires_at)
     values ($1, $2, '', $3, $4, $5, $6, now() + interval '60 minutes')
     returning id, expires_at`,
    [
      chapter.id,
      wanted.userId,
      session.name,
      session.harness,
      session.version,
      JSON.stringify(session.attrs),
    ],
  );
  const batch = inserted[0];
  if (batch === undefined)
    throw new Error("insert into batches returned no row");

  const taken = await db.query<{ number: number }>(
    `with free as (
       select chapter_id, number from pages
       where chapter_id = $1 and batch_id is null
         and ($2::int4multirange is null or number <@ $2::int4multirange)
         and ($3::smallint is null or status = $3::smallint)
       order by number
       limit $4
       for update skip locked
     )
     update pages p set batch_id = $5 from free
     where p.chapter_id = free.chapter_id and p.number = free.number
     returning p.number`,
    [chapter.id, wanted.ranges, wanted.status, wanted.limit, batch.id],
  );
  const merged = mergeRanges(
    taken.map(({ number }) => ({ from: number, to: number })),
  );
  const ranges = fitting(wanted.project, chapter.key, merged);
  const last = ranges.at(-1);
  if (last === undefined) {
    await db.query("delete from batches where id = $1", [batch.id]);
    return null;
  }
  if (ranges.length < merged.length) {
    await db.query(
      "update pages set batch_id = null where batch_id = $1 and number > $2",
      [batch.id, last.to],
    );
  }
  const ref = formatRef({
    project: wanted.project,
    chapter: chapter.key,
    ranges,
  });
  await db.query("update batches set ref = $1 where id = $2", [ref, batch.id]);
  return { batch: ref, ranges, expiresAt: batch.expires_at };
}

export const claim: Claim = async (db, actor, request) => {
  const { ref } = request;
  const data = parse(ClaimSchema, {
    size: request.size,
    ranges: "ranges" in ref ? ref.ranges : undefined,
    minPriority: request.minPriority,
    session: request.session,
  });
  await expireBatches(db);
  return db.tx(async (tx) => {
    const project = await findProject(tx, actor, ref.project);
    if (project.paused)
      throw new HiveError("paused", `Project "${ref.project}" is paused`);
    const status =
      request.status === undefined
        ? null
        : await statusPosition(tx, project.id, request.status);
    const wanted: Wanted = {
      project: ref.project,
      userId: actor.userId,
      ranges: data.ranges === undefined ? null : multirange(data.ranges),
      status,
      // A null limit takes all free pages of the ranges.
      limit: data.size ?? (data.ranges === undefined ? DEFAULT_SIZE : null),
      session: data.session,
    };
    for (const chapter of await candidates(
      tx,
      project.id,
      ref,
      data.minPriority ?? 0,
    )) {
      const claimed = await claimChapter(tx, chapter, wanted);
      if (claimed !== null) return claimed;
    }
    return null;
  });
};

export const keep: Keep = async (db, actor, batches) => {
  const wanted = batches.map((batch) => ({
    batch,
    ref: formatRef(parseRef(batch)),
  }));
  await expireBatches(db);
  const rows = await db.query<{ ref: string }>(
    `update batches set expires_at = now() + interval '60 minutes'
     where user_id = $1 and ref = any($2::text[]) returning ref`,
    [actor.userId, wanted.map((item) => item.ref)],
  );
  const kept = new Set(rows.map((row) => row.ref));
  return {
    expired: wanted
      .filter((item) => !kept.has(item.ref))
      .map((item) => item.batch),
  };
};

interface Held {
  id: number;
  chapterId: number;
  projectId: number;
}

/** The actor's batch, locked until the transaction ends. */
async function findBatch(db: Db, actor: Actor, batch: string): Promise<Held> {
  const ref = parseRef(batch);
  const project = await findProject(db, actor, ref.project);
  const rows = await db.query<{ id: number; chapter_id: number }>(
    `select b.id, b.chapter_id from batches b join chapters c on c.id = b.chapter_id
     where c.project_id = $1 and b.user_id = $2 and b.ref = $3 for update of b`,
    [project.id, actor.userId, formatRef(ref)],
  );
  const row = rows[0];
  if (row === undefined)
    throw new HiveError("not_found", `Batch "${batch}" not found`);
  return { id: row.id, chapterId: row.chapter_id, projectId: project.id };
}

/** Writes and removes attributes of the pages of the batch within the ranges. */
async function writeAttrs(
  db: Db,
  held: Held,
  ranges: string,
  attrs: Record<string, string | null>,
): Promise<void> {
  const entries = Object.entries(attrs);
  const removed = entries
    .filter(([, value]) => value === null)
    .map(([name]) => name);
  const written = entries.filter(([, value]) => value !== null);
  await db.query(
    `delete from attributes a using pages p
     where p.batch_id = $1 and p.number <@ $2::int4multirange
       and a.project_id = $3 and a.chapter_id = $4 and a.page = p.number and a.name = any($5::text[])`,
    [held.id, ranges, held.projectId, held.chapterId, removed],
  );
  await db.query(
    `insert into attributes (project_id, chapter_id, page, name, value)
     select $3, $4, p.number, a.name, a.value
     from pages p cross join unnest($5::text[], $6::text[]) as a(name, value)
     where p.batch_id = $1 and p.number <@ $2::int4multirange
     on conflict (project_id, chapter_id, page, name) do update set value = excluded.value`,
    [
      held.id,
      ranges,
      held.projectId,
      held.chapterId,
      written.map(([name]) => name),
      written.map(([, value]) => value),
    ],
  );
}

export const release: Release = async (db, actor, batch, updates = []) => {
  const data = parse(UpdatesSchema, updates);
  await expireBatches(db);
  await db.tx(async (tx) => {
    const held = await findBatch(tx, actor, batch);
    for (const update of data) {
      const ranges = multirange(update.ranges);
      if (update.status !== undefined) {
        const status = await statusPosition(tx, held.projectId, update.status);
        await tx.query(
          "update pages set status = $1 where batch_id = $2 and number <@ $3::int4multirange",
          [status, held.id, ranges],
        );
      }
      if (update.attrs !== undefined)
        await writeAttrs(tx, held, ranges, update.attrs);
    }
    // on delete set null frees the pages
    await tx.query("delete from batches where id = $1", [held.id]);
  });
};
