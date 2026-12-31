import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { z } from "zod";
import type { Db } from "./contract.js";

// bigint (int8) columns come back as numbers.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations/", import.meta.url));
const SchemaName = z.string().regex(/^[a-z_][a-z0-9_]*$/);

export type PgDb = Db & { close(): Promise<void> };

interface TxState {
  failed: boolean;
}

async function runQuery<Row>(
  source: pg.Pool | pg.PoolClient,
  sql: string,
  params: readonly unknown[] = [],
): Promise<Row[]> {
  const result = await source.query<Row & pg.QueryResultRow>(sql, [...params]);
  return result.rows;
}

/** Db over one client. A tx inside it joins the same transaction. */
function transactionDb(client: pg.PoolClient, state: TxState): Db {
  const db: Db = {
    query: (sql, params) => runQuery(client, sql, params),
    tx: async <T>(fn: (inner: Db) => Promise<T>): Promise<T> => {
      try {
        return await fn(db);
      } catch (error) {
        state.failed = true;
        throw error;
      }
    },
  };
  return db;
}

/** A pool that survives the loss of an idle connection; without a listener the process would end. */
export function createPool(config: pg.PoolConfig): pg.Pool {
  const pool = new pg.Pool({ max: 3, connectionTimeoutMillis: 10_000, ...config });
  pool.on("error", (error) => {
    console.error(error);
  });
  return pool;
}

const DEADLOCK_RETRIES = 3;

function isDeadlock(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "40P01";
}

/** PostgreSQL ends one of two deadlocked transactions; it is run again. */
async function runTransaction<T>(pool: pg.Pool, fn: (db: Db) => Promise<T>): Promise<T> {
  for (let retry = 0; ; retry++) {
    try {
      return await attemptTransaction(pool, fn);
    } catch (error) {
      if (retry === DEADLOCK_RETRIES || !isDeadlock(error)) throw error;
    }
  }
}

async function attemptTransaction<T>(pool: pg.Pool, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  const state: TxState = { failed: false };
  let broken: true | undefined;
  try {
    await client.query("begin");
    const result = await fn(transactionDb(client, state));
    if (state.failed) {
      throw new Error("A nested transaction failed, so the whole transaction is rolled back");
    }
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {
      broken = true;
    });
    throw error;
  } finally {
    client.release(broken);
  }
}

/** One pool per process. With `schema`, every connection uses it as search_path. */
export function createDb(url: string, schema?: string): PgDb {
  const options =
    schema === undefined ? {} : { options: `-c search_path=${SchemaName.parse(schema)}` };
  const pool = createPool({ connectionString: url, ...options });
  return {
    query: (sql, params) => runQuery(pool, sql, params),
    tx: (fn) => runTransaction(pool, fn),
    close: () => pool.end(),
  };
}

/** Applies the migrations not yet in schema_migrations, in name order. Returns their names. */
export async function migrate(db: Db, dir: string = MIGRATIONS_DIR): Promise<string[]> {
  await db.query("create table if not exists schema_migrations (name text primary key)");
  const applied = new Set(
    (await db.query<{ name: string }>("select name from schema_migrations")).map((row) => row.name),
  );
  const files = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort();
  const done: string[] = [];
  for (const name of files) {
    if (applied.has(name)) {
      continue;
    }
    const sql = await readFile(join(dir, name), "utf8");
    await db.tx(async (t) => {
      await t.query(sql);
      await t.query("insert into schema_migrations (name) values ($1)", [name]);
    });
    done.push(name);
  }
  return done;
}
