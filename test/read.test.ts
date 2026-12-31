import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Actor } from "../src/core/types.js";
import { defineProject } from "../src/services/define.js";
import { countProjects, getProject, listChapters, listProjects } from "../src/services/read.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

let db: TestDb;
const owner: Actor = { userId: "owner", isAdmin: false };
const other: Actor = { userId: "other", isAdmin: false };
const root: Actor = { userId: "root", isAdmin: true };

async function idOf(sql: string, params: unknown[]): Promise<number> {
  const rows = await db.query<{ id: number }>(sql, params);
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`no row for ${sql}`);
  return id;
}

async function chapterId(project: string, chapter: string): Promise<number> {
  return idOf(
    "select c.id from chapters c join projects p on p.id = c.project_id where p.key = $1 and c.key = $2",
    [project, chapter],
  );
}

async function projectId(project: string): Promise<number> {
  return idOf("select id from projects where key = $1", [project]);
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

/** A batch on pages [from, to] of a chapter, expiring at the given SQL time. */
async function claim(
  chapter: number,
  from: number,
  to: number,
  expires: string,
): Promise<void> {
  const batch = await idOf(
    `insert into batches (chapter_id, user_id, ref, expires_at) values ($1, 'owner', 'ref', ${expires}) returning id`,
    [chapter],
  );
  await db.query(
    "update pages set batch_id = $1 where chapter_id = $2 and number between $3 and $4",
    [batch, chapter, from, to],
  );
}

beforeAll(async () => {
  db = await testDb("read");
  await addUser(db, "owner");
  await addUser(db, "other");
  await addUser(db, "root", true);

  await defineProject(db, owner, {
    project: "book",
    name: "The Book",
    statuses: ["todo", "review", "done"],
    chapters: [
      { key: "ch1", pages: 3 },
      { key: "ch2", name: "Second", pages: 2 },
    ],
  });
  await defineProject(db, owner, {
    project: "exp",
    name: "Expiring",
    statuses: ["todo"],
    chapters: [{ key: "ch1", pages: 2 }],
  });
  await defineProject(db, owner, {
    project: "mixed",
    name: "Mixed priority",
    statuses: ["todo"],
    chapters: [
      { key: "low", pages: 1, priority: 0 },
      { key: "high", pages: 1, priority: 2 },
    ],
  });
  await defineProject(db, owner, {
    project: "lowp",
    name: "Low only",
    statuses: ["todo"],
    chapters: [{ key: "only", pages: 1, priority: 0 }],
  });
  await defineProject(db, owner, { project: "bare", name: "No chapters", statuses: ["todo"] });
  await defineProject(db, other, {
    project: "theirs",
    name: "Their book",
    statuses: ["todo"],
    chapters: [{ key: "ch1", pages: 1 }],
  });

  // book: ch1 page 1 is done; pages 2-3 are in a live batch. ch2 has no progress.
  await db.query("update pages set status = 2 where chapter_id = $1 and number = 1", [
    await chapterId("book", "ch1"),
  ]);
  await claim(await chapterId("book", "ch1"), 2, 3, "now() + interval '1 hour'");
});

afterAll(async () => {
  await db.close();
});

describe("counts", () => {
  it("add up the pages of a project and count busy ones", async () => {
    const project = await getProject(db, owner, "book", { counts: true });
    expect(project.counts).toEqual({
      total: 5,
      busy: 2,
      byStatus: [
        { name: "todo", pages: 4, final: false },
        { name: "review", pages: 0, final: false },
        { name: "done", pages: 1, final: true },
      ],
    });
  });

  it("give each chapter its own totals, with every status in order", async () => {
    const chapters = await listChapters(db, owner, "book", { counts: true });
    expect(chapters.map((chapter) => [chapter.key, chapter.pageCount, chapter.counts])).toEqual([
      [
        "ch1",
        3,
        {
          total: 3,
          busy: 2,
          byStatus: [
            { name: "todo", pages: 2, final: false },
            { name: "review", pages: 0, final: false },
            { name: "done", pages: 1, final: true },
          ],
        },
      ],
      [
        "ch2",
        2,
        {
          total: 2,
          busy: 0,
          byStatus: [
            { name: "todo", pages: 2, final: false },
            { name: "review", pages: 0, final: false },
            { name: "done", pages: 0, final: true },
          ],
        },
      ],
    ]);
  });

  it("list every status with 0 pages for a project without progress", async () => {
    const project = await getProject(db, owner, "bare", { counts: true });
    expect(project.counts).toEqual({
      total: 0,
      busy: 0,
      byStatus: [{ name: "todo", pages: 0, final: false }],
    });
  });

  it("stop counting a batch that has expired and delete it", async () => {
    await claim(await chapterId("exp", "ch1"), 1, 2, "now() - interval '1 minute'");

    const project = await getProject(db, owner, "exp", { counts: true });
    expect(project.counts?.busy).toBe(0);
    const left = await db.query<{ n: number }>(
      "select count(*)::int n from batches where chapter_id = $1",
      [await chapterId("exp", "ch1")],
    );
    expect(left[0]?.n).toBe(0);
  });
});

describe("priority", () => {
  it("is the highest priority of the chapters", async () => {
    expect((await getProject(db, owner, "mixed", {})).priority).toBe(2);
  });

  it("is low when every chapter is low", async () => {
    expect((await getProject(db, owner, "lowp", {})).priority).toBe(0);
  });

  it("is normal without chapters", async () => {
    expect((await getProject(db, owner, "bare", {})).priority).toBe(1);
  });
});

describe("attributes", () => {
  beforeAll(async () => {
    const book = await projectId("book");
    const ch1 = await chapterId("book", "ch1");
    await db.query(
      `insert into attributes (project_id, chapter_id, name, value) values
       ($1, null, 'size', 'big'), ($1, null, 'color', 'red'), ($1, null, 'zeta', 'last'),
       ($1, $2, 'note', 'first chapter')`,
      [book, ch1],
    );
  });

  it("are absent when not asked for", async () => {
    const project = await getProject(db, owner, "book", {});
    expect("attrs" in project).toBe(false);
    const chapters = await listChapters(db, owner, "book", { attrs: "none" });
    expect(chapters.every((chapter) => !("attrs" in chapter))).toBe(true);
  });

  it("give all values with \"*\", sorted by name", async () => {
    const project = await getProject(db, owner, "book", { attrs: "*" });
    expect(project.attrs).toEqual({ color: "red", size: "big", zeta: "last" });
    expect(Object.keys(project.attrs ?? {})).toEqual(["color", "size", "zeta"]);
  });

  it("give only the names with \"?\", without values", async () => {
    const project = await getProject(db, owner, "book", { attrs: "?" });
    expect(project.attrs).toEqual({ color: null, size: null, zeta: null });
  });

  it("give only the listed names", async () => {
    const project = await getProject(db, owner, "book", { attrs: ["size", "missing"] });
    expect(project.attrs).toEqual({ size: "big" });
  });

  it("give chapter attributes, and only those of the chapter", async () => {
    const chapters = await listChapters(db, owner, "book", { attrs: "*" });
    expect(chapters.map((chapter) => chapter.attrs)).toEqual([{ note: "first chapter" }, {}]);
  });
});

describe("one chapter", () => {
  it("reads the same as its entry in the whole list, with counts and attributes", async () => {
    const options = { counts: true, attrs: "*" } as const;
    const all = await listChapters(db, owner, "book", options);
    for (const chapter of all) {
      const one = await listChapters(db, owner, "book", { ...options, chapter: chapter.key });
      expect(one).toEqual([chapter]);
    }
  });

  it("is an empty list when there is no such chapter", async () => {
    expect(await listChapters(db, owner, "book", { chapter: "nope" })).toEqual([]);
  });
});

describe("access", () => {
  it("lists only the actor's own projects by default", async () => {
    const mine = await listProjects(db, owner, {});
    expect(mine.map((project) => project.key)).toEqual(["bare", "book", "exp", "lowp", "mixed"]);
    const theirs = await listProjects(db, other, {});
    expect(theirs.map((project) => project.key)).toEqual(["theirs"]);
  });

  it("lists the owner's projects for an admin with ownerId", async () => {
    const list = await listProjects(db, root, { ownerId: "owner" });
    expect(list.map((project) => project.key)).toEqual(["bare", "book", "exp", "lowp", "mixed"]);
    expect(await listProjects(db, root, {})).toEqual([]);
  });

  it("refuses a foreign ownerId to a user", async () => {
    const error = await failure(listProjects(db, other, { ownerId: "owner" }));
    expect(error.code).toBe("forbidden");
  });

  it("gives a user not_found for a project of someone else", async () => {
    expect((await failure(getProject(db, other, "book", {}))).code).toBe("not_found");
    expect((await failure(listChapters(db, other, "book", {}))).code).toBe("not_found");
  });

  it("counts the projects of each owner as the lists do, for an admin only", async () => {
    const counts = await countProjects(db, root);
    for (const ownerId of ["owner", "other", "root"]) {
      const list = await listProjects(db, root, { ownerId });
      expect(counts.get(ownerId) ?? 0).toBe(list.length);
    }
    expect((await failure(countProjects(db, owner))).code).toBe("forbidden");
  });

  it("lets an admin read any project", async () => {
    expect((await getProject(db, root, "theirs", {})).ownerId).toBe("other");
    expect((await listChapters(db, root, "book", {})).length).toBe(2);
  });
});

describe("chapters by status", () => {
  it("keeps only the chapters with a page in the status, with all their counts", async () => {
    const done = await listChapters(db, owner, "book", { status: "done", counts: true });
    expect(done.map((chapter) => [chapter.key, chapter.counts?.total])).toEqual([["ch1", 3]]);
    const todo = await listChapters(db, owner, "book", { status: "todo" });
    expect(todo.map((chapter) => chapter.key)).toEqual(["ch1", "ch2"]);
    expect(await listChapters(db, owner, "book", { status: "review" })).toEqual([]);
  });

  it("refuses a status the project does not have", async () => {
    const error = await failure(listChapters(db, owner, "book", { status: "lost" }));
    expect(error.code).toBe("invalid");
  });
});
