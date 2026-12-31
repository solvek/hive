/** The batches of an owner's projects: those out now and those that ended. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { parseRanges } from "../core/ranges.js";
import type { Actor } from "../core/types.js";
import type { Db } from "../db/contract.js";
import { toPriority } from "./common.js";
import type { BatchInfo, BatchOverview, EndedBatch, ListBatches, ListEndedBatches } from "./contract.js";
import { heldPagesOf, HISTORY_LIMIT, type Outcome } from "./history.js";
import { sessionOf, type SessionRow } from "./session.js";
import { expireBatches } from "./work.js";

const StatusesSchema = z.array(z.object({ name: z.string(), pages: z.number() }));

/** The columns both lists read. The table that holds the batch is t. */
const INFO_COLUMNS = `t.id, t.ref, p.key as project, p.name as project_name, p.paused,
  c.key as chapter, c.name as chapter_name, c.priority,
  t.session_name, t.harness, t.version, t.session_attrs, t.claimed_at,
  case when t.user_id <> p.owner_id then u.email end as claimed_by`;
const INFO_JOINS = `join chapters c on c.id = t.chapter_id
  join projects p on p.id = c.project_id
  left join "user" u on u.id = t.user_id`;

interface InfoRow extends SessionRow {
  id: number;
  ref: string;
  project: string;
  project_name: string;
  paused: boolean;
  chapter: string;
  chapter_name: string;
  priority: number;
  claimed_by: string | null;
  claimed_at: Date;
  kept_at: Date;
}

interface EndedRow extends InfoRow {
  pages: string;
  statuses_before: unknown;
  statuses_after: unknown;
  ended_at: Date;
  outcome: Outcome;
  reason: string | null;
}

/** Whose batches are read; expired ones are ended first. */
async function ownerOf(db: Db, actor: Actor, ownerId = actor.userId): Promise<string> {
  if (ownerId !== actor.userId && !actor.isAdmin) {
    throw new HiveError("forbidden", "Only an admin may list the work of another user");
  }
  await expireBatches(db);
  return ownerId;
}

function infoOf(row: InfoRow): Omit<BatchInfo, "ranges"> {
  return {
    ref: row.ref,
    number: row.id,
    project: { key: row.project, name: row.project_name, paused: row.paused },
    chapter: { key: row.chapter, name: row.chapter_name, priority: toPriority(row.priority) },
    session: sessionOf(row),
    ...(row.claimed_by === null ? {} : { claimedBy: row.claimed_by }),
    claimedAt: row.claimed_at,
    keptAt: row.kept_at,
  };
}

/** By project and chapter, then the pages. */
function byPlace(a: BatchOverview, b: BatchOverview): number {
  const left = `${a.project.key} ${a.chapter.key}`;
  const right = `${b.project.key} ${b.chapter.key}`;
  if (left !== right) return left < right ? -1 : 1;
  return (a.ranges[0]?.from ?? 0) - (b.ranges[0]?.from ?? 0);
}

export const listBatches: ListBatches = async (db, actor, options = {}) => {
  const ownerId = await ownerOf(db, actor, options.ownerId);
  const rows = await db.query<InfoRow & { expires_at: Date }>(
    `select ${INFO_COLUMNS}, t.expires_at - interval '60 minutes' as kept_at, t.expires_at
     from batches t ${INFO_JOINS} where p.owner_id = $1`,
    [ownerId],
  );
  const held = await heldPagesOf(db, rows.map((row) => row.id));
  return rows
    .map((row) => ({
      ...infoOf(row),
      ranges: held.get(row.id)?.ranges ?? [],
      statuses: held.get(row.id)?.statuses ?? [],
      expiresAt: row.expires_at,
    }))
    .sort(byPlace);
};

export const listEndedBatches: ListEndedBatches = async (db, actor, options = {}) => {
  const ownerId = await ownerOf(db, actor, options.ownerId);
  const rows = await db.query<EndedRow>(
    `select ${INFO_COLUMNS}, t.kept_at, t.pages, t.statuses_before, t.statuses_after, t.ended_at, t.outcome, t.reason
     from batch_history t ${INFO_JOINS} where p.owner_id = $1
     order by t.ended_at desc, t.id desc limit $2`,
    [ownerId, HISTORY_LIMIT],
  );
  return rows.map((row): EndedBatch => ({
    ...infoOf(row),
    ranges: parseRanges(row.pages),
    ...(row.statuses_before === null ? {} : { before: StatusesSchema.parse(row.statuses_before) }),
    after: StatusesSchema.parse(row.statuses_after),
    endedAt: row.ended_at,
    outcome: row.outcome,
    ...(row.reason === null ? {} : { reason: row.reason }),
  }));
};
