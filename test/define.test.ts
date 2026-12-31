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
  ["a project name of 201 characters", { ...book, name: "a".repeat(201) }],
  ["a chapter name of 201 characters", { ...book, chapters: [{ key: "ch1", name: "a".repeat(201), pages: 1 }] }],
  ["a status of 201 characters", { ...book, statuses: ["a".repeat(201)] }],
  ["a NUL character in the project name", { ...book, name: "The\u0000Book" }],
  ["a NUL character in a chapter name", { ...book, chapters: [{ key: "ch1", name: "a\u0000b", pages: 1 }] }],
  ["a NUL character in a status", { ...book, statuses: ["to\u0000do"] }],
  [
    "more than 100000 new pages in one call",
    {
      ...book,
      chapters: [
        { key: "ch1", pages: 60000 },
        { key: "ch2", pages: 40001 },
      ],
    },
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

  it("accepts names of exactly 200 characters", async () => {
    const db = await open("define_name_max");
    await defineProject(db, owner, {
      project: "book",
      name: "n".repeat(200),
      statuses: ["s".repeat(200)],
      chapters: [{ key: "ch1", name: "c".repeat(200), pages: 1 }],
    });
    expect(await count(db, "projects")).toBe(1);
  });

  it("accepts exactly 100000 new pages in one call", async () => {
    const db = await open("define_pages_max");
    await defineProject(db, owner, {
      project: "book",
      name: "The Book",
      statuses: ["todo"],
      chapters: [
        { key: "ch1", pages: 60000 },
        { key: "ch2", pages: 40000 },
      ],
    });
    expect(await count(db, "pages")).toBe(100000);
  });

  it("refuses new chapters that add more than 100000 pages in one call, and adds none", async () => {
    const db = await open("change_pages_max");
    await defineProject(db, owner, book);
    const error = await failure(
      defineProject(db, owner, {
        project: "book",
        chapters: [
          { key: "ch3", pages: 60000 },
          { key: "ch4", pages: 40001 },
        ],
      }),
    );
    expect(error.code).toBe("invalid");
    expect(await count(db, "chapters")).toBe(2);
    expect(await count(db, "pages")).toBe(5);
  });
});

describe("defineProject on an existing project", () => {
  const stranger: Actor = { userId: "stranger", isAdmin: false };

  const changes: [string, ProjectDefinition][] = [
    ["other statuses", { project: "book", name: "Renamed", statuses: ["todo"] }],
    ["the same statuses in another order", { project: "book", name: "Renamed", statuses: ["done", "todo"] }],
    [
      "deleting a chapter that is not there",
      { project: "book", name: "Renamed", chapters: [{ key: "ch3", delete: true }] },
    ],
    ["a final status that is none", { project: "book", name: "Renamed", final: ["lost"] }],
    ["only final statuses", { project: "book", name: "Renamed", final: ["todo", "done"] }],
    ["a new chapter without pages", { project: "book", name: "Renamed", chapters: [{ key: "ch3" }] }],
  ];

  it("changes name and paused of the owner's project", async () => {
    const db = await open("change_flags");
    await defineProject(db, owner, book);
    await defineProject(db, owner, { project: "book", name: "Renamed", paused: true });
    expect(await db.query("select name, paused from projects")).toEqual([
      { name: "Renamed", paused: true },
    ]);
    expect(await count(db, "chapters")).toBe(2);
    expect(await count(db, "pages")).toBe(5);
  });

  it("adds a chapter with its pages and keeps the old pages", async () => {
    const db = await open("change_add");
    await defineProject(db, owner, book);
    await defineProject(db, owner, { project: "book", chapters: [{ key: "ch3", pages: 4 }] });
    expect(await db.query("select key, page_count from chapters order by key")).toEqual([
      { key: "ch1", page_count: 3 },
      { key: "ch2", page_count: 2 },
      { key: "ch3", page_count: 4 },
    ]);
    expect(await count(db, "pages")).toBe(9);
    expect(
      await db.query(
        "select p.number from pages p join chapters c on c.id = p.chapter_id where c.key = 'ch1' order by p.number",
      ),
    ).toEqual([{ number: 1 }, { number: 2 }, { number: 3 }]);
  });

  it("changes the name and the priority of a known chapter", async () => {
    const db = await open("change_chapter");
    await defineProject(db, owner, book);
    await defineProject(db, owner, {
      project: "book",
      chapters: [{ key: "ch2", name: "Renamed", priority: 0 }],
    });
    expect(await db.query("select key, name, priority from chapters order by key")).toEqual([
      { key: "ch1", name: "ch1", priority: 1 },
      { key: "ch2", name: "Renamed", priority: 0 },
    ]);
  });

  it("a project priority sets all chapters, and a chapter's own priority wins over it", async () => {
    const db = await open("change_priority");
    await defineProject(db, owner, book);
    await defineProject(db, owner, {
      project: "book",
      priority: 0,
      chapters: [{ key: "ch2", priority: 2 }],
    });
    expect(await db.query("select key, priority from chapters order by key")).toEqual([
      { key: "ch1", priority: 0 },
      { key: "ch2", priority: 2 },
    ]);
    await defineProject(db, owner, { project: "book", priority: 2 });
    expect(await db.query("select priority from chapters order by key")).toEqual([
      { priority: 2 },
      { priority: 2 },
    ]);
  });

  it("accepts statuses and pages equal to the stored ones", async () => {
    const db = await open("change_equal");
    await defineProject(db, owner, book);
    await defineProject(db, owner, {
      project: "book",
      statuses: ["todo", "done"],
      chapters: [{ key: "ch1", pages: 3 }],
    });
    expect(await count(db, "statuses")).toBe(2);
    expect(await count(db, "pages")).toBe(5);
  });

  it.each(changes.map(([label, input], index) => ({ label, input, index })))(
    "refuses $label as invalid and changes nothing",
    async ({ input, index }) => {
      const db = await open(`change_invalid_${String(index)}`);
      await defineProject(db, owner, book);
      const error = await failure(defineProject(db, owner, input));
      expect(error.code).toBe("invalid");
      expect(await db.query("select name from projects")).toEqual([{ name: "The Book" }]);
      expect(await db.query("select name from statuses order by position")).toEqual([
        { name: "todo" },
        { name: "done" },
      ]);
      expect(await count(db, "chapters")).toBe(2);
      expect(await count(db, "pages")).toBe(5);
    },
  );

  it("gives a stranger conflict, saying the key is taken, and leaves the project as it was", async () => {
    const db = await open("change_stranger");
    await defineProject(db, owner, book);
    const error = await failure(
      defineProject(db, stranger, { project: "book", name: "Mine" }),
    );
    expect(error.code).toBe("conflict");
    expect(error.message).toBe('Key "book" is taken');
    expect(await db.query("select name from projects")).toEqual([{ name: "The Book" }]);
  });

  it("gives a stranger conflict for a new project of a key that is taken", async () => {
    const db = await open("change_stranger_new");
    await defineProject(db, owner, book);
    const error = await failure(
      defineProject(db, stranger, { project: "book", name: "Mine", statuses: ["todo"] }),
    );
    expect(error.code).toBe("conflict");
    expect(await count(db, "statuses")).toBe(2);
  });

  it("lets an admin change another owner's project and names that owner", async () => {
    const db = await open("change_admin");
    await defineProject(db, owner, book);
    const result = await defineProject(
      db,
      { userId: "root", isAdmin: true },
      { project: "book", name: "Admin" },
    );
    expect(result).toEqual({ otherOwnerEmail: "owner@example.com" });
    expect(await db.query("select name from projects")).toEqual([{ name: "Admin" }]);
  });

  it("names no other owner when the owner changes the own project", async () => {
    const db = await open("change_own");
    await defineProject(db, owner, book);
    const result = await defineProject(db, owner, { project: "book", name: "Mine" });
    expect(result).toEqual({ otherOwnerEmail: null });
  });
});

async function finalStatuses(db: TestDb): Promise<string[]> {
  const rows = await db.query<{ name: string }>("select name from statuses where final order by position");
  return rows.map((row) => row.name);
}

describe("final statuses", () => {
  const statuses = ["todo", "duplicate", "done"];

  it("is the last status of a new project unless named", async () => {
    const db = await open("final_default");
    await defineProject(db, owner, book);
    expect(await finalStatuses(db)).toEqual(["done"]);
  });

  it("can be several, and can change on an existing project", async () => {
    const db = await open("final_named");
    await defineProject(db, owner, { ...book, statuses, final: ["duplicate", "done"] });
    expect(await finalStatuses(db)).toEqual(["duplicate", "done"]);
    await defineProject(db, owner, { project: "book", final: ["duplicate"] });
    expect(await finalStatuses(db)).toEqual(["duplicate"]);
    await defineProject(db, owner, { project: "book", name: "Renamed" });
    expect(await finalStatuses(db)).toEqual(["duplicate"]);
  });

  it("is none for a project with one status", async () => {
    const db = await open("final_single");
    await defineProject(db, owner, { ...book, statuses: ["todo"] });
    expect(await finalStatuses(db)).toEqual([]);
  });
});

/** The sizes of the chapters, and whether the rows of pages agree. */
async function sizes(db: TestDb): Promise<[string, number, number][]> {
  const rows = await db.query<{ key: string; page_count: number; pages: number }>(
    `select c.key, c.page_count, count(p.number)::int as pages
     from chapters c left join pages p on p.chapter_id = c.id group by c.id order by c.key`,
  );
  return rows.map((row) => [row.key, row.page_count, row.pages]);
}

/** A batch on page 1 of ch1 that ends at the given SQL time. */
async function hold(db: TestDb, expires: string): Promise<void> {
  const rows = await db.query<{ id: number }>(
    `insert into batches (chapter_id, user_id, ref, expires_at)
     select id, 'owner', 'ref', ${expires} from chapters where key = 'ch1' returning id`,
  );
  await db.query(
    "update pages set batch_id = $1 where number = 1 and chapter_id in (select id from chapters where key = 'ch1')",
    [rows[0]?.id],
  );
}

describe("untouched chapters", () => {
  const resize = { project: "book", chapters: [{ key: "ch1", pages: 5 }] };
  const remove = { project: "book", chapters: [{ key: "ch1", delete: true }] };
  const ch1 = "(select id from chapters where key = 'ch1')";

  it("get more or fewer pages", async () => {
    const db = await open("untouched_resize");
    await defineProject(db, owner, book);
    await defineProject(db, owner, resize);
    expect(await sizes(db)).toEqual([["ch1", 5, 5], ["ch2", 2, 2]]);
    await defineProject(db, owner, { project: "book", chapters: [{ key: "ch1", pages: 1 }] });
    expect(await sizes(db)).toEqual([["ch1", 1, 1], ["ch2", 2, 2]]);
  });

  it("are deleted with their notes, and the key can be used again", async () => {
    const db = await open("untouched_delete");
    await defineProject(db, owner, book);
    await db.query(
      `insert into attributes (project_id, chapter_id, name, value)
       select project_id, id, 'source', 'x' from chapters where key = 'ch1'`,
    );
    await defineProject(db, owner, remove);
    expect(await sizes(db)).toEqual([["ch2", 2, 2]]);
    expect(await count(db, "attributes")).toBe(0);
    await defineProject(db, owner, { project: "book", chapters: [{ key: "ch1", pages: 2 }] });
    expect(await sizes(db)).toEqual([["ch1", 2, 2], ["ch2", 2, 2]]);
  });

  const worked: [string, string, (db: TestDb) => Promise<unknown>][] = [
    ["a page in another status", "status", (db) => db.query(`update pages set status = 1 where chapter_id = ${ch1} and number = 2`)],
    ["a held page", "held", (db) => hold(db, "now() + interval '1 hour'")],
    [
      "a page with attributes",
      "attrs",
      (db) =>
        db.query(
          `insert into attributes (project_id, chapter_id, page, name, value)
           select project_id, id, 1, 'note', 'faded' from chapters where key = 'ch1'`,
        ),
    ],
  ];

  it.each(worked)("are no longer untouched with %s", async (_, name, work) => {
    const db = await open(`untouched_${name}`);
    await defineProject(db, owner, book);
    await work(db);
    for (const change of [resize, remove]) {
      const error = await failure(defineProject(db, owner, { ...change, name: "Renamed" }));
      expect(error.code).toBe("conflict");
    }
    expect(await sizes(db)).toEqual([["ch1", 3, 3], ["ch2", 2, 2]]);
    expect(await db.query("select name from projects")).toEqual([{ name: "The Book" }]);
  });

  it("do not count a batch that has run out", async () => {
    const db = await open("untouched_expired");
    await defineProject(db, owner, book);
    await hold(db, "now() - interval '1 minute'");
    await defineProject(db, owner, remove);
    expect(await sizes(db)).toEqual([["ch2", 2, 2]]);
  });

  it("grow within the page limit of one call", async () => {
    const db = await open("untouched_limit");
    await defineProject(db, owner, book);
    const error = await failure(
      defineProject(db, owner, {
        project: "book",
        chapters: [{ key: "ch1", pages: 100_000 }, { key: "ch3", pages: 10 }],
      }),
    );
    expect(error.code).toBe("invalid");
    expect(await sizes(db)).toEqual([["ch1", 3, 3], ["ch2", 2, 2]]);
  });
});
