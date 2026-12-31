import { afterAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Actor } from "../src/core/types.js";
import type { ProjectDefinition } from "../src/services/contract.js";
import { defineProject } from "../src/services/define.js";
import { deleteProject, setPaused, setPriority } from "../src/services/manage.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const opened: TestDb[] = [];
const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const admin: Actor = { userId: "root", isAdmin: true };

async function open(name: string): Promise<TestDb> {
  const db = await testDb(name);
  opened.push(db);
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "root", true);
  await defineProject(db, owner, book);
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

async function priorities(db: TestDb): Promise<{ key: string; priority: number }[]> {
  return db.query("select key, priority from chapters order by key");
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

afterAll(async () => {
  await Promise.all(opened.map((db) => db.close()));
});

describe("deleteProject", () => {
  it("removes the project with its statuses, chapters, pages, attributes and batches", async () => {
    const db = await open("manage_delete");
    await db.query(
      "insert into attributes (project_id, name, value) select id, 'color', 'red' from projects",
    );
    await db.query(
      "insert into attributes (project_id, chapter_id, page, name, value) select p.id, c.id, 1, 'mark', 'y' from chapters c join projects p on p.id = c.project_id",
    );
    await db.query(
      "insert into batches (chapter_id, user_id, ref, expires_at) select id, 'owner', 'book-ch1-1', now() + interval '1 hour' from chapters where key = 'ch1'",
    );
    expect(await count(db, "pages")).toBe(5);

    await deleteProject(db, owner, "book");

    expect(await count(db, "projects")).toBe(0);
    expect(await count(db, "statuses")).toBe(0);
    expect(await count(db, "chapters")).toBe(0);
    expect(await count(db, "pages")).toBe(0);
    expect(await count(db, "attributes")).toBe(0);
    expect(await count(db, "batches")).toBe(0);
  });

  it("lets an admin delete another user's project", async () => {
    const db = await open("manage_delete_admin");
    await deleteProject(db, admin, "book");
    expect(await count(db, "projects")).toBe(0);
  });

  it("gives not_found to a stranger and keeps the project", async () => {
    const db = await open("manage_delete_stranger");
    const error = await failure(deleteProject(db, stranger, "book"));
    expect(error.code).toBe("not_found");
    expect(await count(db, "projects")).toBe(1);
    expect(await count(db, "pages")).toBe(5);
  });

  it("gives not_found for a project that does not exist", async () => {
    const db = await open("manage_delete_missing");
    const error = await failure(deleteProject(db, owner, "nope"));
    expect(error.code).toBe("not_found");
  });
});

describe("setPaused", () => {
  it("pauses and resumes the project", async () => {
    const db = await open("manage_pause");
    await setPaused(db, owner, "book", true);
    expect(await db.query("select paused from projects")).toEqual([{ paused: true }]);

    await setPaused(db, owner, "book", false);
    expect(await db.query("select paused from projects")).toEqual([{ paused: false }]);
  });

  it("gives not_found to a stranger and leaves the flag as it was", async () => {
    const db = await open("manage_pause_stranger");
    const error = await failure(setPaused(db, stranger, "book", true));
    expect(error.code).toBe("not_found");
    expect(await db.query("select paused from projects")).toEqual([{ paused: false }]);
  });

  it("gives not_found for a project that does not exist", async () => {
    const db = await open("manage_pause_missing");
    const error = await failure(setPaused(db, owner, "nope", true));
    expect(error.code).toBe("not_found");
  });
});

describe("setPriority", () => {
  it("sets the priority of one chapter and keeps the others", async () => {
    const db = await open("manage_priority_one");
    await setPriority(db, owner, "book", 0, "ch1");
    expect(await priorities(db)).toEqual([
      { key: "ch1", priority: 0 },
      { key: "ch2", priority: 2 },
    ]);
  });

  it("sets the priority of all chapters when no chapter is given", async () => {
    const db = await open("manage_priority_all");
    await setPriority(db, owner, "book", 0);
    expect(await priorities(db)).toEqual([
      { key: "ch1", priority: 0 },
      { key: "ch2", priority: 0 },
    ]);
  });

  it("gives not_found for a chapter that does not exist and changes nothing", async () => {
    const db = await open("manage_priority_chapter_missing");
    const error = await failure(setPriority(db, owner, "book", 0, "nope"));
    expect(error.code).toBe("not_found");
    expect(await priorities(db)).toEqual([
      { key: "ch1", priority: 1 },
      { key: "ch2", priority: 2 },
    ]);
  });

  it("gives not_found to a stranger and changes nothing", async () => {
    const db = await open("manage_priority_stranger");
    const error = await failure(setPriority(db, stranger, "book", 0));
    expect(error.code).toBe("not_found");
    expect(await priorities(db)).toEqual([
      { key: "ch1", priority: 1 },
      { key: "ch2", priority: 2 },
    ]);
  });
});
