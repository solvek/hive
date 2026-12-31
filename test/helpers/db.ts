import pg from "pg";
import { z } from "zod";
import type { Db } from "../../src/db/contract.js";
import { createDb, migrate } from "../../src/db/pool.js";

export type TestDb = Db & { close(): Promise<void> };

/** One connection holds the locks of every database this test file has open, so that few are used. */
let shared: Promise<pg.Client> | undefined;
/** By schema: settles when the database is closed. A session lock alone would not stop this process. */
const open = new Map<string, Promise<void>>();
/** pg takes one query at a time on a connection, and every open database shares one. */
let queue: Promise<unknown> = Promise.resolve();

function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run);
  queue = next.catch(() => undefined);
  return next;
}

async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

/** Waits until no one holds the name, here or in another process. Returns the function that frees it. */
async function acquire(url: string, schema: string): Promise<() => Promise<void>> {
  while (open.has(schema)) await open.get(schema);
  let done = (): void => undefined;
  open.set(schema, new Promise<void>((resolve) => (done = resolve)));
  shared ??= connect(url);
  const connection = shared;
  const client = await connection;
  // Polling: a blocking wait would also block the unlocks that go through the same connection.
  for (;;) {
    const { rows } = await inTurn(() =>
      client.query<{ locked: boolean }>("select pg_try_advisory_lock(hashtext($1)) as locked", [schema]),
    );
    if (rows[0]?.locked === true) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return async () => {
    await inTurn(() => client.query("select pg_advisory_unlock(hashtext($1))", [schema]));
    open.delete(schema);
    done();
    if (open.size === 0 && shared === connection) {
      shared = undefined;
      await client.end();
    }
  };
}

/**
 * Fresh migrated schema `test_<name>`. An advisory lock on the name is held until close(),
 * so a second test process with the same name waits instead of dropping the first one's tables.
 * Do not open the same name twice in one test before closing: the second call would wait forever.
 */
export async function testDb(name: string): Promise<TestDb> {
  const { DATABASE_URL: url } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  const schema = `test_${z.string().regex(/^[a-z0-9_]+$/).parse(name)}`;

  const release = await acquire(url, schema);
  try {
    const admin = createDb(url);
    try {
      await admin.query(`drop schema if exists ${schema} cascade`);
      await admin.query(`create schema ${schema}`);
    } finally {
      await admin.close();
    }
  } catch (error) {
    await release();
    throw error;
  }

  const db = createDb(url, schema);
  try {
    await migrate(db);
  } catch (error) {
    await db.close();
    await release();
    throw error;
  }

  return {
    query: <Row>(sql: string, params?: readonly unknown[]) => db.query<Row>(sql, params),
    tx: <T>(fn: (inner: Db) => Promise<T>) => db.tx(fn),
    close: async (): Promise<void> => {
      await db.close();
      await release();
    },
  };
}
