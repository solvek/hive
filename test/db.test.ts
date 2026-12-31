import { afterAll, describe, expect, it } from "vitest";
import { migrate } from "../src/db/pool.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const opened: TestDb[] = [];

async function open(name: string): Promise<TestDb> {
  const db = await testDb(name);
  opened.push(db);
  await addUser(db, "owner");
  return db;
}

const insertProject = "insert into projects (owner_id, key, name) values ($1, $2, $3)";

async function projectCount(db: TestDb): Promise<number> {
  const rows = await db.query<{ n: number }>("select count(*) as n from projects");
  return rows[0]?.n ?? -1;
}

afterAll(async () => {
  await Promise.all(opened.map((db) => db.close()));
});

describe("database", () => {
  it("a second testDb with the same name waits until the first one closes", async () => {
    const first = await open("isolation");
    await first.query(insertProject, ["owner", "first", "First"]);
    let secondOpened = false;
    const second = testDb("isolation").then((db) => {
      secondOpened = true;
      return db;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(secondOpened).toBe(false);
    expect(await projectCount(first)).toBe(1);
    await first.close();
    opened.splice(opened.indexOf(first), 1);
    const reopened = await second;
    opened.push(reopened);
    expect(await projectCount(reopened)).toBe(0);
  });

  it("a second migrate applies nothing", async () => {
    const db = await open("migrate");
    expect(await migrate(db)).toEqual([]);
    expect(await migrate(db)).toEqual([]);
  });

  it("a tx that throws leaves no row", async () => {
    const db = await open("tx");
    await expect(
      db.tx(async (t) => {
        await t.query(insertProject, ["owner", "abc", "Project"]);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await projectCount(db)).toBe(0);
  });

  it("an inner tx error rolls back the outer one", async () => {
    const db = await open("nested");
    await expect(
      db.tx(async (outer) => {
        await outer.query(insertProject, ["owner", "outer", "Outer"]);
        await outer.tx(async (inner) => {
          await inner.query(insertProject, ["owner", "inner", "Inner"]);
          throw new Error("inner failed");
        });
      }),
    ).rejects.toThrow("inner failed");
    expect(await projectCount(db)).toBe(0);
  });

  it("an inner tx error still rolls back the outer one when the outer catches it", async () => {
    const db = await open("nested_caught");
    await expect(
      db.tx(async (outer) => {
        await outer.query(insertProject, ["owner", "outer", "Outer"]);
        await outer.tx(() => Promise.reject(new Error("inner failed"))).catch(() => undefined);
      }),
    ).rejects.toThrow(/rolled back/);
    expect(await projectCount(db)).toBe(0);
  });
});
