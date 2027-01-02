/** Recording and reading how many pages of each chapter were in each status, by half hour, for a day. */
import { SLOT_MS, SLOTS, slotTotals, type Snapshot } from "../core/trend.js";
import type { Db } from "../db/contract.js";
import { findProject } from "./access.js";
import { findChapter } from "./common.js";
import type { GetTrend } from "./contract.js";

/** The start of the half hour of a time: $2, or else the database's present time. */
const SLOT_OF = "date_bin('30 minutes', coalesce($2::timestamptz, clock_timestamp()), '2000-01-01 00:00:00+00')";

/**
 * Records the present pages by status of the chapters whose statuses changed, and drops what no chart
 * needs any more. Call it in the transaction of the change, after it. `at` is for tests.
 */
export async function recordTrend(db: Db, chapterIds: readonly number[], at?: Date): Promise<void> {
  if (chapterIds.length === 0) return;
  const ids = [...new Set(chapterIds)];
  await db.tx(async (tx) => {
    // Changes of one chapter are counted one after another, so the later count sees the earlier change.
    // The chapters are locked in one order, so that two calls cannot deadlock here.
    await tx.query("select id from chapters where id = any($1::bigint[]) order by id for no key update", [ids]);
    const [row] = await tx.query<{ slot: Date }>(
      `insert into chapter_trend (chapter_id, slot, counts)
       select c.id, t.slot, array(
         select count(p.number)::int
         from statuses s left join pages p on p.chapter_id = c.id and p.status = s.position
         where s.project_id = c.project_id
         group by s.position order by s.position
       )
       from chapters c, (select ${SLOT_OF} as slot) t
       where c.id = any($1::bigint[])
       on conflict (chapter_id, slot) do update set counts = excluded.counts
       returning slot`,
      [ids, at ?? null],
    );
    if (row === undefined) return;
    // The newest record at or before the first half hour of the day is what that day starts from.
    const start = new Date(row.slot.getTime() - (SLOTS - 1) * SLOT_MS);
    await tx.query(
      `delete from chapter_trend h
       where h.chapter_id = any($1::bigint[]) and h.slot < (
         select max(o.slot) from chapter_trend o where o.chapter_id = h.chapter_id and o.slot <= $2
       )`,
      [ids, start],
    );
  });
}

export const getTrend: GetTrend = async (db, actor, project, options = {}) => {
  const access = await findProject(db, actor, project);
  const chapterId = options.chapter === undefined ? null : await findChapter(db, access.id, options.chapter);
  const statuses = await db.query<{ name: string; final: boolean }>(
    "select name, final from statuses where project_id = $1 order by position",
    [access.id],
  );
  const [clock] = await db.query<{ end: Date }>(
    `select date_bin('30 minutes', coalesce($1::timestamptz, now()), '2000-01-01 00:00:00+00') as "end"`,
    [options.now ?? null],
  );
  if (clock === undefined) throw new Error("The database gave no time");
  const snapshots = await db.query<Snapshot>(
    `select h.chapter_id as chapter, h.slot, h.counts
     from chapter_trend h join chapters c on c.id = h.chapter_id
     where c.project_id = $1 and ($2::bigint is null or c.id = $2)
     order by h.slot`,
    [access.id, chapterId],
  );
  return { end: clock.end, statuses, points: slotTotals(snapshots, clock.end, statuses.length) };
};
