import pg from "pg";
import { z } from "zod";
import type { Db } from "../../src/db/contract.js";
import { createDb, migrate } from "../../src/db/pool.js";

export type TestDb = Db & { close(): Promise<void> };

/**
 * Fresh migrated schema `test_<name>`. An advisory lock on the name is held until close(),
 * so a second test process with the same name waits instead of dropping the first one's tables.
 * Do not open the same name twice in one test file: the second call would wait forever.
 */
export async function testDb(name: string): Promise<TestDb> {
  const { DATABASE_URL: url } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  const schema = `test_${z.string().regex(/^[a-z0-9_]+$/).parse(name)}`;

  const lock = new pg.Client({ connectionString: url });
  await lock.connect();
  try {
    await lock.query("select pg_advisory_lock(hashtext($1))", [schema]);
    const admin = createDb(url);
    try {
      await admin.query(`drop schema if exists ${schema} cascade`);
      await admin.query(`create schema ${schema}`);
    } finally {
      await admin.close();
    }
  } catch (error) {
    await lock.end();
    throw error;
  }

  const db = createDb(url, schema);
  try {
    await migrate(db);
  } catch (error) {
    await db.close();
    await lock.end();
    throw error;
  }

  return {
    query: <Row>(sql: string, params?: readonly unknown[]) => db.query<Row>(sql, params),
    tx: <T>(fn: (inner: Db) => Promise<T>) => db.tx(fn),
    close: async (): Promise<void> => {
      await db.close();
      await lock.end();
    },
  };
}
