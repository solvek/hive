/**
 * The limit of wrong current passwords: at most 5 per user, then none for 15 minutes.
 * Counted in Better Auth's rateLimit table, because instances share no memory.
 */
import type { Db } from "../db/contract.js";

const MAX_GUESSES = 5;
const WINDOW_MS = 15 * 60_000;

const key = (userId: string) => `password:${userId}`;

/**
 * Counts a try before the password is checked, so that parallel requests cannot pass the limit.
 * False: the limit is reached, do not check the password. A refused try does not extend the wait.
 */
export async function takePasswordGuess(db: Db, userId: string): Promise<boolean> {
  const rows = await db.query(
    `insert into "rateLimit" as r (id, key, count, "lastRequest")
     values ($1, $1, 1, (extract(epoch from now()) * 1000)::bigint)
     on conflict (key) do update set
       count = case when r."lastRequest" <= excluded."lastRequest" - $2::bigint then 1 else r.count + 1 end,
       "lastRequest" = excluded."lastRequest"
     where r.count < $3 or r."lastRequest" <= excluded."lastRequest" - $2::bigint
     returning 1`,
    [key(userId), WINDOW_MS, MAX_GUESSES],
  );
  return rows.length > 0;
}

/** The password was right: the count starts again. */
export async function forgetPasswordGuesses(db: Db, userId: string): Promise<void> {
  await db.query(`delete from "rateLimit" where key = $1`, [key(userId)]);
}
