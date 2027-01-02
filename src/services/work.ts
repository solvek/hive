/** Taking pages into work: claim, keep, release and the expiry of batches. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { formatRanges, mergeRanges, type Range } from "../core/ranges.js";
import { formatRef, parseRef } from "../core/refs.js";
import type { Actor, Ref } from "../core/types.js";
import type { Db } from "../db/contract.js";
import { findProject } from "./access.js";
import { closeBatches } from "./history.js";
import { recordTrend } from "./trend.js";
import { ChangesSchema, writeAttrs } from "./attrs.js";
import {
  findChapter,
  hasNoNul,
  multirange,
  NO_NUL_MESSAGE,
  PageSchema,
  parseOrInvalid,
  PrioritySchema,
  RangesSchema,
  statusPosition,
} from "./common.js";
import type {
  Claim,
  Claimed,
  ClaimRequest,
  ExpireBatches,
  Keep,
  Release,
} from "./contract.js";

const DEFAULT_SIZE = 10;
const MAX_REASON = 500;
/** The index on batches.ref cannot hold much more, so a very fragmented claim takes fewer pages. */
const MAX_REF = 2000;

const SessionSchema = z.object({
  name: z.string(),
  harness: z.string(),
  version: z.string(),
  attrs: z.record(z.string(), z.string()),
});

const ClaimSchema = z.object({
  size: PageSchema.optional(),
  ranges: RangesSchema.min(1).optional(),
  minPriority: PrioritySchema.optional(),
  session: SessionSchema,
});

/** Why a batch is given back unfinished; empty when it is done. */
const ReasonSchema = z
  .string()
  .trim()
  .max(MAX_REASON)
  .refine(hasNoNul, NO_NUL_MESSAGE);

const UpdatesSchema = z.array(
  z.object({
    ranges: RangesSchema.min(1),
    status: z.string().optional(),
    attrs: ChangesSchema.optional(),
  }),
);

export const expireBatches: ExpireBatches = async (db) => {
  const [due] = await db.query<{ any: boolean }>(
    'select exists (select 1 from batches where expires_at < now()) as "any"',
  );
  if (due?.any !== true) return;
  await db.tx(async (tx) => {
    // Rows locked by another transaction are left for the next call, so that two calls cannot deadlock.
    const rows = await tx.query<{ id: number }>(
      "select id from batches where expires_at < now() for update skip locked",
    );
    await closeBatches(tx, rows.map((row) => row.id), "expired");
  });
};

interface ChapterRow {
  id: number;
  project: string;
  key: string;
  status: number | null; // the position of the asked status in this project
}

/** The projects a claim may take from, locked so that a pause that is being saved is seen. */
async function claimableProjects(db: Db, actor: Actor, ref: Ref | undefined): Promise<number[]> {
  if (ref === undefined) {
    const rows = await db.query<{ id: number }>(
      "select id from projects where owner_id = $1 and not paused order by id for share",
      [actor.userId],
    );
    return rows.map((row) => row.id);
  }
  const project = await findProject(db, actor, ref.project);
  const state = await db.query<{ paused: boolean }>(
    "select paused from projects where id = $1 for share",
    [project.id],
  );
  if (state[0]?.paused !== false) throw new HiveError("paused", `Project "${ref.project}" is paused`);
  if ("chapter" in ref) await findChapter(db, project.id, ref.chapter);
  return [project.id];
}

/** A status that none of the projects has is a mistake, not an absence of work. */
async function requireStatus(db: Db, projects: number[], name: string): Promise<void> {
  const rows = await db.query("select 1 from statuses where project_id = any($1) and name = $2 limit 1", [
    projects,
    name,
  ]);
  if (rows.length === 0) throw new HiveError("invalid", `Unknown status "${name}"`);
}

interface Filter {
  chapter: string | null;
  ranges: string | null;
  status: string | null;
  unfinished: boolean; // leave out pages in a final status
  minPriority: number;
}

/** The chapters that have pages to give, in the order to try them. */
async function candidates(db: Db, projects: number[], filter: Filter): Promise<ChapterRow[]> {
  return db.query<ChapterRow>(
    `select id, project, key, status from (
       select c.id, c.key, c.priority, p.id as project_id, p.key as project,
         (select s.position from statuses s where s.project_id = p.id and s.name = $4) as status
       from chapters c join projects p on p.id = c.project_id
       where p.id = any($1::bigint[]) and ($2::text is null or c.key = $2) and c.priority >= $6
     ) c
     where ($4::text is null or status is not null) and exists (
       select 1 from pages pg
       where pg.chapter_id = c.id and pg.batch_id is null
         and ($3::int4multirange is null or pg.number <@ $3::int4multirange)
         and (c.status is null or pg.status = c.status)
         and not ($5::boolean and exists (
           select 1 from statuses f where f.project_id = c.project_id and f.position = pg.status and f.final
         ))
     )
     order by priority desc, project collate "C", key collate "C"`,
    [projects, filter.chapter, filter.ranges, filter.status, filter.unfinished, filter.minPriority],
  );
}

/** The leading ranges whose batch ref still fits into MAX_REF characters. */
function fitting(
  project: string,
  chapter: string,
  ranges: readonly Range[],
): Range[] {
  // 20 characters are left for the number of the batch.
  let length = formatRef({ project, chapter }).length + 20;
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
  userId: string;
  ranges: string | null;
  unfinished: boolean;
  limit: number | null;
  session: ClaimRequest["session"];
}

/** The status of the first free unfinished page of a chapter: a batch holds one kind of work. */
async function firstStatus(db: Db, chapter: ChapterRow): Promise<{ position: number; name: string } | undefined> {
  const rows = await db.query<{ position: number; name: string }>(
    `select s.position, s.name
     from pages p
     join chapters c on c.id = p.chapter_id
     join statuses s on s.project_id = c.project_id and s.position = p.status
     where p.chapter_id = $1 and p.batch_id is null and not s.final
     order by p.number
     limit 1
     for update of p skip locked`,
    [chapter.id],
  );
  return rows[0];
}

/** A batch of free pages of one chapter, or null without leaving a trace. */
async function claimChapter(
  db: Db,
  chapter: ChapterRow,
  wanted: Wanted,
): Promise<Claimed | null> {
  const { session } = wanted;
  const chosen = wanted.unfinished ? await firstStatus(db, chapter) : undefined;
  if (wanted.unfinished && chosen === undefined) return null;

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
    [chapter.id, wanted.ranges, chosen?.position ?? chapter.status, wanted.limit, batch.id],
  );
  const merged = mergeRanges(
    taken.map(({ number }) => ({ from: number, to: number })),
  );
  const ranges = fitting(chapter.project, chapter.key, merged);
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
  // The number tells this claim from an earlier or later one of the same pages.
  const ref = `${formatRef({ project: chapter.project, chapter: chapter.key, ranges })}#${String(batch.id)}`;
  // With the ref, what the pages were when taken, to show what became of them.
  await db.query(
    `update batches b set ref = $1, claimed_statuses = (
       select jsonb_agg(jsonb_build_object('name', x.name, 'pages', x.pages) order by x.position)
       from (
         select s.name, s.position, count(*)::int as pages
         from pages p
         join chapters c on c.id = p.chapter_id
         join statuses s on s.project_id = c.project_id and s.position = p.status
         where p.batch_id = b.id
         group by s.name, s.position
       ) x
     ) where b.id = $2`,
    [ref, batch.id],
  );
  const claimed: Claimed = { batch: ref, ranges, expiresAt: batch.expires_at };
  if (chosen !== undefined) claimed.status = chosen.name;
  return claimed;
}

export const claim: Claim = async (db, actor, request) => {
  const { ref } = request;
  const data = parseOrInvalid(ClaimSchema, {
    size: request.size,
    ranges: ref !== undefined && "ranges" in ref ? ref.ranges : undefined,
    minPriority: request.minPriority,
    session: request.session,
  }, "Claim");
  await expireBatches(db);
  return db.tx(async (tx) => {
    const projects = await claimableProjects(tx, actor, ref);
    if (projects.length === 0) return null;
    if (request.status !== undefined) await requireStatus(tx, projects, request.status);
    const ranges = data.ranges === undefined ? null : multirange(data.ranges);
    const wanted: Wanted = {
      userId: actor.userId,
      ranges,
      unfinished: request.status === undefined && ranges === null,
      // A null limit takes all free pages of the ranges.
      limit: data.size ?? (ranges === null ? DEFAULT_SIZE : null),
      session: data.session,
    };
    const chapters = await candidates(tx, projects, {
      chapter: ref !== undefined && "chapter" in ref ? ref.chapter : null,
      ranges,
      status: request.status ?? null,
      unfinished: wanted.unfinished,
      minPriority: data.minPriority ?? 0,
    });
    for (const chapter of chapters) {
      const claimed = await claimChapter(tx, chapter, wanted);
      if (claimed !== null) return claimed;
    }
    return null;
  });
};

/** A batch reference as it is stored: the ranges in their compact form, with the number of the claim. */
function storedRef(batch: string): string {
  const number = /#\d+$/.exec(batch)?.[0] ?? "";
  return formatRef(parseRef(batch)) + number;
}

export const keep: Keep = async (db, actor, batches) => {
  const wanted = batches.map((batch) => ({ batch, ref: storedRef(batch) }));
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
    [project.id, actor.userId, storedRef(batch)],
  );
  const row = rows[0];
  if (row === undefined)
    throw new HiveError("not_found", `Batch "${batch}" not found`);
  return { id: row.id, chapterId: row.chapter_id, projectId: project.id };
}

/** The pages of the batch within the ranges, in order. */
async function heldPages(db: Db, held: Held, ranges: string): Promise<number[]> {
  const rows = await db.query<{ number: number }>(
    "select number from pages where batch_id = $1 and number <@ $2::int4multirange order by number",
    [held.id, ranges],
  );
  return rows.map((row) => row.number);
}

/** The parts of the ranges that are not among the held pages (sorted, in order). */
function notHeld(ranges: readonly Range[], held: readonly number[]): Range[] {
  const gaps: Range[] = [];
  for (const range of ranges) {
    let next = range.from;
    for (const number of held) {
      if (number < range.from) continue;
      if (number > range.to) break;
      if (number > next) gaps.push({ from: next, to: number - 1 });
      next = Math.max(next, number + 1);
    }
    if (next <= range.to) gaps.push({ from: next, to: range.to });
  }
  return mergeRanges(gaps);
}

export const release: Release = async (db, actor, batch, updates = [], reason) => {
  const data = parseOrInvalid(UpdatesSchema, updates, "Updates");
  const why = parseOrInvalid(ReasonSchema, reason ?? "", "Reason");
  await expireBatches(db);
  const ignored = await db.tx(async (tx) => {
    const held = await findBatch(tx, actor, batch);
    const left: Range[] = [];
    let changed = false;
    for (const update of data) {
      const ranges = multirange(update.ranges);
      const pages = await heldPages(tx, held, ranges);
      left.push(...notHeld(update.ranges, pages));
      if (update.status !== undefined) {
        const status = await statusPosition(tx, held.projectId, update.status);
        const rows = await tx.query(
          "update pages set status = $1 where batch_id = $2 and number <@ $3::int4multirange and status <> $1 returning 1",
          [status, held.id, ranges],
        );
        changed ||= rows.length > 0;
      }
      if (update.attrs !== undefined) {
        await writeAttrs(tx, { projectId: held.projectId, chapterId: held.chapterId, pages }, update.attrs);
      }
    }
    if (changed) await recordTrend(tx, [held.chapterId]);
    await closeBatches(tx, [held.id], why === "" ? "done" : "rejected", why === "" ? undefined : why);
    return mergeRanges(left);
  });
  return { ignored };
};
