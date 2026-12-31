import { z } from "zod";
import type { Db } from "../../src/db/contract.js";
import { createDb, migrate } from "../../src/db/pool.js";

export type TestDb = Db & { close(): Promise<void> };

/** Fresh schema `test_<name>`, migrated. Each test file passes its own name. */
export async function testDb(name: string): Promise<TestDb> {
  const { DATABASE_URL: url } = z
    .object({ DATABASE_URL: z.url() })
    .parse(process.env);
  const safeName = z.string().regex(/^[a-z0-9_]+$/).parse(name);
  const schema = `test_${safeName}`;

  const admin = createDb(url);
  try {
    await admin.query(`drop schema if exists ${schema} cascade`);
    await admin.query(`create schema ${schema}`);
  } finally {
    await admin.close();
  }

  const db = createDb(url, schema);
  await migrate(db);
  return db;
}
