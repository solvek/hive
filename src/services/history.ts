/** What a batch holds, and what is kept of a batch once it ends. */
import { formatRanges, mergeRanges, type Range } from "../core/ranges.js";
import type { Db } from "../db/contract.js";

/** Ended batches kept for one owner; older ones are deleted. */
export const HISTORY_LIMIT = 100;

export type Outcome = "done" | "rejected" | "expired";

export interface Held {
  ranges: Range[];
  statuses: { name: string; pages: number }[]; // of those pages, in the project's order
}

/** Consecutive pages of one batch in one status. */
interface RunRow {
  batch_id: number;
  status: string;
  from: number;
  to: number;
}

/** The pages each of the batches holds now, by batch number. A batch without pages is absent. */
export async function heldPagesOf(db: Db, ids: readonly number[]): Promise<Map<number, Held>> {
  const runs = await db.query<RunRow>(
    `select batch_id, s.name as status, min(number) as "from", max(number) as "to"
     from (
       select pg.batch_id, c.project_id, pg.number, pg.status,
         pg.number - row_number() over (partition by pg.batch_id, pg.status order by pg.number) as run
       from pages pg join chapters c on c.id = pg.chapter_id
       where pg.batch_id = any($1::bigint[])
     ) x
     join statuses s on s.project_id = x.project_id and s.position = x.status
     group by batch_id, s.name, s.position, run
     order by s.position, "from"`,
    [ids],
  );
  const found = new Map<number, { ranges: Range[]; statuses: Map<string, number> }>();
  for (const run of runs) {
    const entry = found.get(run.batch_id) ?? { ranges: [], statuses: new Map<string, number>() };
    entry.ranges.push({ from: run.from, to: run.to });
    entry.statuses.set(run.status, (entry.statuses.get(run.status) ?? 0) + run.to - run.from + 1);
    found.set(run.batch_id, entry);
  }
  return new Map(
    [...found].map(([id, { ranges, statuses }]) => [
      id,
      { ranges: mergeRanges(ranges), statuses: [...statuses].map(([name, pages]) => ({ name, pages })) },
    ]),
  );
}

/** Deletes what is over the limit among the owners of the given ended batches. */
async function prune(db: Db, ids: readonly number[]): Promise<void> {
  await db.query(
    `delete from batch_history where id in (
       select id from (
         select h.id, row_number() over (partition by p.owner_id order by h.ended_at desc, h.id desc) as place
         from batch_history h join projects p on p.id = h.project_id
         where p.owner_id in (
           select o.owner_id from batch_history n join projects o on o.id = n.project_id where n.id = any($1::bigint[])
         )
       ) ranked
       where place > $2
     )`,
    [ids, HISTORY_LIMIT],
  );
}

/**
 * Ends batches: records them and frees their pages. The caller holds their rows locked, in a
 * transaction. An expired batch ended when its hour ran out, whenever that is noticed.
 */
export async function closeBatches(tx: Db, ids: readonly number[], outcome: Outcome, reason?: string): Promise<void> {
  if (ids.length === 0) return;
  const held = await heldPagesOf(tx, ids);
  for (const [id, { ranges, statuses }] of held) {
    await tx.query(
      `insert into batch_history (id, project_id, chapter_id, user_id, ref, session_name, harness, version,
         session_attrs, pages, statuses_before, statuses_after, claimed_at, kept_at, ended_at, outcome, reason)
       select b.id, c.project_id, b.chapter_id, b.user_id, b.ref, b.session_name, b.harness, b.version,
         b.session_attrs, $2, b.claimed_statuses, $3, b.claimed_at, b.expires_at - interval '60 minutes',
         case when $4 = 'expired' then b.expires_at else now() end, $4, $5
       from batches b join chapters c on c.id = b.chapter_id
       where b.id = $1`,
      [id, formatRanges(ranges), JSON.stringify(statuses), outcome, reason ?? null],
    );
  }
  // on delete set null frees the pages
  await tx.query("delete from batches where id = any($1::bigint[])", [ids]);
  await prune(tx, [...held.keys()]);
}
