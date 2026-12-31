import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, migrate } from "../src/db/pool.js";
import { addUser } from "./helpers/user.js";

const schema = "test_migration_final";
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

describe("migration 0005", () => {
  it("makes the last status of existing projects final, unless it is their only one", async () => {
    await admin.query(`drop schema if exists ${schema} cascade`);
    await admin.query(`create schema ${schema}`);
    // The database as released before the migration.
    dir = await mkdtemp(join(tmpdir(), "hive-migrations-"));
    const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith(".sql") && file < "0005");
    for (const file of files) await copyFile(join(MIGRATIONS_DIR, file), join(dir, file));
    await migrate(db, dir);
    await addUser(db, "u");
    await db.query("insert into projects (key, name, owner_id) values ('two', 'Two', 'u'), ('one', 'One', 'u')");
    await db.query(
      `insert into statuses (project_id, position, name)
       select p.id, s.position, s.name from projects p
       join (values ('two', 0, 'todo'), ('two', 1, 'duplicate'), ('two', 2, 'done'), ('one', 0, 'todo'))
         as s(key, position, name) on s.key = p.key`,
    );

    await migrate(db);

    expect(
      await db.query(
        `select p.key, s.name from statuses s join projects p on p.id = s.project_id where s.final`,
      ),
    ).toEqual([{ key: "two", name: "done" }]);
  });
});
