/** The batches that are out now: which pages, of what, and who holds them. */
import { HiveError } from "../core/errors.js";
import { mergeRanges, type Range } from "../core/ranges.js";
import type { ListBatches } from "./contract.js";
import { sessionOf, type SessionRow } from "./session.js";
import { toPriority } from "./common.js";
import { expireBatches } from "./work.js";

interface BatchRow extends SessionRow {
  id: number;
  ref: string;
  project: string;
  project_id: number;
  project_name: string;
  paused: boolean;
  chapter: string;
  chapter_name: string;
  priority: number;
  claimed_by: string | null;
  claimed_at: Date;
  kept_at: Date;
  expires_at: Date;
}

/** Consecutive pages of one batch in one status. */
interface RunRow {
  batch_id: number;
  status: string;
  position: number;
  from: number;
  to: number;
}

export const listBatches: ListBatches = async (db, actor, options = {}) => {
  const ownerId = options.ownerId ?? actor.userId;
  if (ownerId !== actor.userId && !actor.isAdmin) {
    throw new HiveError("forbidden", "Only an admin may list the work of another user");
  }
  await expireBatches(db);
  const batches = await db.query<BatchRow>(
    `select b.id, b.ref, p.key as project, p.id as project_id, p.name as project_name, p.paused,
       c.key as chapter, c.name as chapter_name, c.priority,
       b.session_name, b.harness, b.version, b.session_attrs,
       case when b.user_id <> p.owner_id then u.email end as claimed_by,
       b.claimed_at, b.expires_at - interval '60 minutes' as kept_at, b.expires_at
     from batches b
     join chapters c on c.id = b.chapter_id
     join projects p on p.id = c.project_id
     left join "user" u on u.id = b.user_id
     where p.owner_id = $1`,
    [ownerId],
  );
  const runs = await db.query<RunRow>(
    `select batch_id, s.name as status, s.position, min(number) as "from", max(number) as "to"
     from (
       select pg.batch_id, c.project_id, pg.number, pg.status,
         pg.number - row_number() over (partition by pg.batch_id, pg.status order by pg.number) as run
       from pages pg join chapters c on c.id = pg.chapter_id
       where pg.batch_id = any($1::bigint[])
     ) x
     join statuses s on s.project_id = x.project_id and s.position = x.status
     group by batch_id, s.name, s.position, run
     order by s.position, "from"`,
    [batches.map((batch) => batch.id)],
  );

  const overviews = batches.map((batch) => {
    const ranges: Range[] = [];
    const statuses = new Map<string, number>();
    for (const run of runs) {
      if (run.batch_id !== batch.id) continue;
      ranges.push({ from: run.from, to: run.to });
      statuses.set(run.status, (statuses.get(run.status) ?? 0) + run.to - run.from + 1);
    }
    return {
      ref: batch.ref,
      number: batch.id,
      project: { key: batch.project, name: batch.project_name, paused: batch.paused },
      chapter: { key: batch.chapter, name: batch.chapter_name, priority: toPriority(batch.priority) },
      ranges: mergeRanges(ranges),
      statuses: [...statuses].map(([name, pages]) => ({ name, pages })),
      session: sessionOf(batch),
      ...(batch.claimed_by === null ? {} : { claimedBy: batch.claimed_by }),
      claimedAt: batch.claimed_at,
      keptAt: batch.kept_at,
      expiresAt: batch.expires_at,
    };
  });
  // By project and chapter, then the pages.
  const place = (item: (typeof overviews)[number]) => `${item.project.key} ${item.chapter.key}`;
  return overviews.sort(
    (a, b) =>
      (place(a) < place(b) ? -1 : place(a) > place(b) ? 1 : 0) || (a.ranges[0]?.from ?? 0) - (b.ranges[0]?.from ?? 0),
  );
};
