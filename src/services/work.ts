/** Taking pages into work: claim, keep, release and the expiry of batches. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { formatRanges, mergeRanges, type Range } from "../core/ranges.js";
import { formatRef, parseRef } from "../core/refs.js";
import type { Actor, Ref } from "../core/types.js";
import type { Db } from "../db/contract.js";
import { findProject } from "./access.js";
import { ChangesSchema, writeAttrs } from "./attrs.js";
import {
  multirange,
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

const UpdatesSchema = z.array(
  z.object({
    ranges: RangesSchema.min(1),
    status: z.string().optional(),
    attrs: ChangesSchema.optional(),
  }),
);

export const expireBatches: ExpireBatches = async (db) => {
  // Rows locked by another transaction are left for the next call, so that two calls cannot deadlock.
  await db.query(
    `delete from batches where id in
       (select id from batches where expires_at < now() for update skip locked)`,
  );
};

interface ChapterRow {
  id: number;
  key: string;
  priority: number;
  has_free: boolean;
}

/** The chapters a claim may take pages from, in the order to try them. */
async function candidates(
  db: Db,
  projectId: number,
  ref: Ref,
  minPriority: number,
  wanted: Wanted,
): Promise<ChapterRow[]> {
  const only = "chapter" in ref ? ref.chapter : null;
  const rows = await db.query<ChapterRow>(
    `select c.id, c.key, c.priority,
       exists (
         select 1 from pages p
         where p.chapter_id = c.id and p.batch_id is null
           and ($3::int4multirange is null or p.number <@ $3::int4multirange)
           and ($4::smallint is null or p.status = $4::smallint)
       ) has_free
     from chapters c
     where c.project_id = $1 and ($2::text is null or c.key = $2)
     order by c.priority desc, c.key collate "C"`,
    [projectId, only, wanted.ranges, wanted.status],
  );
  if (only !== null && rows.length === 0) {
    throw new HiveError("not_found", `Chapter "${only}" not found`);
  }
  return rows.filter((row) => row.has_free && row.priority >= minPriority);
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
  // The number tells this claim from an earlier or later one of the same pages.
  const ref = `${formatRef({ project: wanted.project, chapter: chapter.key, ranges })}#${String(batch.id)}`;
  await db.query("update batches set ref = $1 where id = $2", [ref, batch.id]);
  return { batch: ref, ranges, expiresAt: batch.expires_at };
}

export const claim: Claim = async (db, actor, request) => {
  const { ref } = request;
  const data = parseOrInvalid(ClaimSchema, {
    size: request.size,
    ranges: "ranges" in ref ? ref.ranges : undefined,
    minPriority: request.minPriority,
    session: request.session,
  }, "Claim");
  await expireBatches(db);
  return db.tx(async (tx) => {
    const project = await findProject(tx, actor, ref.project);
    // The lock makes a pause that is being saved visible: a claim after it must fail.
    const state = await tx.query<{ paused: boolean }>(
      "select paused from projects where id = $1 for share",
      [project.id],
    );
    if (state[0]?.paused !== false)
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
      wanted,
    )) {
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

export const release: Release = async (db, actor, batch, updates = []) => {
  const data = parseOrInvalid(UpdatesSchema, updates, "Updates");
  await expireBatches(db);
  const ignored = await db.tx(async (tx) => {
    const held = await findBatch(tx, actor, batch);
    const left: Range[] = [];
    for (const update of data) {
      const ranges = multirange(update.ranges);
      const pages = await heldPages(tx, held, ranges);
      left.push(...notHeld(update.ranges, pages));
      if (update.status !== undefined) {
        const status = await statusPosition(tx, held.projectId, update.status);
        await tx.query(
          "update pages set status = $1 where batch_id = $2 and number <@ $3::int4multirange",
          [status, held.id, ranges],
        );
      }
      if (update.attrs !== undefined) {
        await writeAttrs(tx, { projectId: held.projectId, chapterId: held.chapterId, pages }, update.attrs);
      }
    }
    // on delete set null frees the pages
    await tx.query("delete from batches where id = $1", [held.id]);
    return mergeRanges(left);
  });
  return { ignored };
};
