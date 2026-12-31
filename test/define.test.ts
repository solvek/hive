import { afterAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Actor } from "../src/core/types.js";
import type { ProjectDefinition } from "../src/services/contract.js";
import { defineProject } from "../src/services/define.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const opened: TestDb[] = [];
const owner: Actor = { userId: "owner", isAdmin: false };

async function open(name: string): Promise<TestDb> {
  const db = await testDb(name);
  opened.push(db);
  await addUser(db, "owner");
  return db;
}

async function failure(promise: Promise<unknown>): Promise<HiveError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HiveError) return error;
    throw error;
  }
  throw new Error("expected a HiveError");
}

async function count(db: TestDb, table: string): Promise<number> {
  const rows = await db.query<{ n: number }>(`select count(*) as n from ${table}`);
  return rows[0]?.n ?? -1;
}

const book: ProjectDefinition = {
  project: "book",
  name: "The Book",
  statuses: ["todo", "done"],
  chapters: [
    { key: "ch1", pages: 3 },
    { key: "ch2", name: "Second", pages: 2, priority: 2 },
  ],
};

const invalidInputs: [string, ProjectDefinition][] = [
  ["a key with a dash", { ...book, project: "bad-key" }],
  ["a key with capitals", { ...book, project: "Book" }],
  ["a key longer than 6 characters", { ...book, project: "abcdefg" }],
  ["an empty key", { ...book, project: "" }],
  ["no name", { project: "book", statuses: ["todo"] }],
  ["a blank name", { ...book, name: "   " }],
  ["no statuses", { project: "book", name: "The Book" }],
  ["an empty list of statuses", { ...book, statuses: [] }],
  [
    "21 statuses",
    { ...book, statuses: Array.from({ length: 21 }, (_, i) => `s${String(i)}`) },
  ],
  ["a duplicate status", { ...book, statuses: ["todo", "todo"] }],
  ["a blank status", { ...book, statuses: ["todo", " "] }],
  ["a chapter without pages", { ...book, chapters: [{ key: "ch1" }] }],
  ["a chapter with 0 pages", { ...book, chapters: [{ key: "ch1", pages: 0 }] }],
  ["a chapter with 100001 pages", { ...book, chapters: [{ key: "ch1", pages: 100001 }] }],
  ["a chapter with fractional pages", { ...book, chapters: [{ key: "ch1", pages: 1.5 }] }],
  ["a chapter with a bad key", { ...book, chapters: [{ key: "CH1", pages: 1 }] }],
  [
    "two chapters with one key",
    { ...book, chapters: [{ key: "ch1", pages: 1 }, { key: "ch1", pages: 2 }] },
  ],
];

afterAll(async () => {
  await Promise.all(opened.map((db) => db.close()));
});

describe("defineProject", () => {
  it("writes the project, its statuses, chapters and pages", async () => {
    const db = await open("define_rows");
    await defineProject(db, owner, book);

    expect(
      await db.query("select owner_id, key, name, paused from projects"),
    ).toEqual([{ owner_id: "owner", key: "book", name: "The Book", paused: false }]);
    expect(await db.query("select position, name from statuses order by position")).toEqual([
      { position: 0, name: "todo" },
      { position: 1, name: "done" },
    ]);
    expect(
      await db.query("select key, name, priority, page_count from chapters order by key"),
    ).toEqual([
      { key: "ch1", name: "ch1", priority: 1, page_count: 3 },
      { key: "ch2", name: "Second", priority: 2, page_count: 2 },
    ]);
    expect(
      await db.query(
        "select c.key as chapter, p.number from pages p join chapters c on c.id = p.chapter_id order by c.key, p.number",
      ),
    ).toEqual([
      { chapter: "ch1", number: 1 },
      { chapter: "ch1", number: 2 },
      { chapter: "ch1", number: 3 },
      { chapter: "ch2", number: 1 },
      { chapter: "ch2", number: 2 },
    ]);
  });

  it("stores a project without chapters", async () => {
    const db = await open("define_empty");
    await defineProject(db, owner, { project: "bare", name: "Bare", statuses: ["todo"] });
    expect(await count(db, "projects")).toBe(1);
    expect(await count(db, "chapters")).toBe(0);
    expect(await count(db, "pages")).toBe(0);
  });

  it("keeps paused, and a project priority sets chapters that have none of their own", async () => {
    const db = await open("define_flags");
    await defineProject(db, owner, { ...book, paused: true, priority: 0 });
    expect(await db.query("select paused from projects")).toEqual([{ paused: true }]);
    expect(
      await db.query("select key, priority from chapters order by key"),
    ).toEqual([
      { key: "ch1", priority: 0 },
      { key: "ch2", priority: 2 },
    ]);
  });

  it.each(invalidInputs.map(([label, input], index) => ({ label, input, index })))(
    "refuses $label as invalid and stores nothing",
    async ({ input, index }) => {
      const db = await open(`define_invalid_${String(index)}`);
      const error = await failure(defineProject(db, owner, input));
      expect(error.code).toBe("invalid");
      expect(await count(db, "projects")).toBe(0);
      expect(await count(db, "statuses")).toBe(0);
      expect(await count(db, "chapters")).toBe(0);
      expect(await count(db, "pages")).toBe(0);
    },
  );

  it("refuses a taken key as conflict and leaves the first project as it was", async () => {
    const db = await open("define_conflict");
    await defineProject(db, owner, book);
    const error = await failure(
      defineProject(db, owner, { ...book, name: "Other", chapters: [{ key: "ch9", pages: 5 }] }),
    );
    expect(error.code).toBe("conflict");
    expect(await db.query("select name from projects")).toEqual([{ name: "The Book" }]);
    expect(await count(db, "chapters")).toBe(2);
    expect(await count(db, "pages")).toBe(5);
  });
});
