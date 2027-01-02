import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, migrate } from "../src/db/pool.js";
import { addUser } from "./helpers/user.js";

const schema = "test_migration_trend";
const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));
const url = process.env.DATABASE_URL ?? "";
const admin = createDb(url);
const db = createDb(url, schema);
let dir: string | undefined;

afterAll(async () => {
  await db.close();
  await admin.query(`drop schema if exists ${schema} cascade`);
  await admin.close();
  if (dir !== undefined) await rm(dir, { recursive: true });
});

describe("migration 0008", () => {
  it("records the present state of existing chapters", async () => {
    await admin.query(`drop schema if exists ${schema} cascade`);
    await admin.query(`create schema ${schema}`);
    // The database as released before the migration.
    dir = await mkdtemp(join(tmpdir(), "hive-migrations-"));
    const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith(".sql") && file < "0008");
    for (const file of files) await copyFile(join(MIGRATIONS_DIR, file), join(dir, file));
    await migrate(db, dir);
    await addUser(db, "u");
    await db.query("insert into projects (key, name, owner_id) values ('p', 'P', 'u')");
    await db.query(
      `insert into statuses (project_id, position, name)
       select p.id, s.position, s.name from projects p,
       (values (0, 'todo'), (1, 'doing'), (2, 'done')) as s(position, name)`,
    );
    await db.query("insert into chapters (project_id, key, name, page_count) select id, 'c', 'C', 5 from projects");
    await db.query(
      `insert into pages (chapter_id, number, status)
       select c.id, n, case when n > 3 then 2 else 0 end from chapters c, generate_series(1, 5) n`,
    );

    await migrate(db);

    expect(await db.query("select counts from chapter_trend")).toEqual([{ counts: [3, 0, 2] }]);
  });
});
