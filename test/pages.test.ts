import { afterAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Actor, Ref } from "../src/core/types.js";
import type { PageQuery } from "../src/services/contract.js";
import { defineProject } from "../src/services/define.js";
import { listPages, setStatus } from "../src/services/pages.js";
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

afterAll(async () => {
  await Promise.all(opened.map((db) => db.close()));
});

/** Project with chapter ch1 (5 pages, low priority) and ch2 (4 pages, high priority); all pages "todo". */
async function project(db: TestDb, key: string): Promise<void> {
  await defineProject(db, owner, {
    project: key,
    name: "The Book",
    statuses: ["todo", "doing", "done"],
    chapters: [
      { key: "ch1", pages: 5, priority: 0 },
      { key: "ch2", pages: 4, priority: 2 },
    ],
  });
}

/** Takes pages into a batch of the owner, as claim will do; expiresAt defaults to an hour ahead. */
async function take(
  db: TestDb,
  key: string,
  chapter: string,
  numbers: number[],
  options: { expiresAt?: string; session?: boolean } = {},
): Promise<void> {
  const session = options.session ?? true;
  const batch = await db.query<{ id: number }>(
    `insert into batches (chapter_id, user_id, ref, session_name, harness, version, session_attrs, expires_at)
     select c.id, 'owner', $3, $4, $5, $6, $7::jsonb, $8::timestamptz
     from chapters c join projects p on p.id = c.project_id
     where p.key = $1 and c.key = $2
     returning id`,
    [
      key,
      chapter,
      `${key}-${chapter}`,
      session ? "agent-1" : "",
      session ? "claude" : "",
      session ? "1.0" : "",
      JSON.stringify(session ? { model: "fictional" } : {}),
      options.expiresAt ?? "2099-01-01T00:00:00Z",
    ],
  );
  await db.query(
    `update pages set batch_id = $1
     where number = any($2::int[])
       and chapter_id = (select c.id from chapters c join projects p on p.id = c.project_id
                         where p.key = $3 and c.key = $4)`,
    [batch[0]?.id, numbers, key, chapter],
  );
}

function query(ref: Ref, extra: Partial<PageQuery> = {}): PageQuery {
  return { ref, ...extra };
}

describe("listPages", () => {
  it("filters by chapter and by page ranges", async () => {
    const db = await open("pages_ranges");
    await project(db, "rng");

    const pages = await listPages(db, owner, query({
      project: "rng",
      chapter: "ch1",
      ranges: [{ from: 2, to: 3 }, { from: 5, to: 5 }],
    }));
    expect(pages.map((p) => [p.chapter, p.number])).toEqual([["ch1", 2], ["ch1", 3], ["ch1", 5]]);
    expect(pages.every((p) => p.status === "todo" && !p.busy)).toBe(true);

    const chapter = await listPages(db, owner, query({ project: "rng", chapter: "ch2" }));
    expect(chapter).toHaveLength(4);
  });

  it("orders by chapter key, then page number, across all chapters of a project", async () => {
    const db = await open("pages_order");
    await project(db, "ord");

    const pages = await listPages(db, owner, query({ project: "ord" }));
    expect(pages.map((p) => `${p.chapter}-${String(p.number)}`)).toEqual([
      "ch1-1", "ch1-2", "ch1-3", "ch1-4", "ch1-5",
      "ch2-1", "ch2-2", "ch2-3", "ch2-4",
    ]);
  });

  it("filters by status name and rejects an unknown status", async () => {
    const db = await open("pages_status");
    await project(db, "sts");
    await setStatus(db, owner, { project: "sts", chapter: "ch1", ranges: [{ from: 1, to: 2 }] }, "done");

    const done = await listPages(db, owner, query({ project: "sts" }, { status: "done" }));
    expect(done.map((p) => `${p.chapter}-${String(p.number)}`)).toEqual(["ch1-1", "ch1-2"]);

    const todo = await listPages(db, owner, query({ project: "sts" }, { status: "todo" }));
    expect(todo).toHaveLength(7);

    const error = await failure(listPages(db, owner, query({ project: "sts" }, { status: "nope" })));
    expect(error.code).toBe("invalid");
  });

  it("filters by minimum chapter priority", async () => {
    const db = await open("pages_priority");
    await project(db, "pri");

    const high = await listPages(db, owner, query({ project: "pri" }, { minPriority: 2 }));
    expect(high.map((p) => p.chapter)).toEqual(["ch2", "ch2", "ch2", "ch2"]);

    const normal = await listPages(db, owner, query({ project: "pri" }, { minPriority: 1 }));
    expect(normal).toHaveLength(4);
  });

  it("applies limit and offset after the ordering", async () => {
    const db = await open("pages_limit");
    await project(db, "lim");

    const pages = await listPages(db, owner, query({ project: "lim" }, { limit: 3, offset: 2 }));
    expect(pages.map((p) => `${p.chapter}-${String(p.number)}`)).toEqual(["ch1-3", "ch1-4", "ch1-5"]);
  });

  it("uses a limit of 500 by default and rejects more than 5000", async () => {
    const db = await open("pages_limit_bounds");
    await project(db, "bnd");

    expect(await listPages(db, owner, query({ project: "bnd" }))).toHaveLength(9);

    const error = await failure(listPages(db, owner, query({ project: "bnd" }, { limit: 5001 })));
    expect(error.code).toBe("invalid");
    const zero = await failure(listPages(db, owner, query({ project: "bnd" }, { limit: 0 })));
    expect(zero.code).toBe("invalid");
  });

  it("gives a busy page its batch session and leaves a free page without one", async () => {
    const db = await open("pages_busy");
    await project(db, "bsy");
    await take(db, "bsy", "ch1", [1]);

    const pages = await listPages(db, owner, query({ project: "bsy", chapter: "ch1", ranges: [{ from: 1, to: 2 }] }));
    const [busy, free] = pages;
    expect(busy?.busy).toBe(true);
    expect(busy?.session).toEqual({
      name: "agent-1",
      harness: "claude",
      version: "1.0",
      attrs: { model: "fictional" },
    });
    expect(free?.busy).toBe(false);
    expect(free?.session).toBeUndefined();
  });

  it("frees pages of an expired batch before reading", async () => {
    const db = await open("pages_expired");
    await project(db, "exp");
    await take(db, "exp", "ch1", [1, 2], { expiresAt: "2000-01-01T00:00:00Z", session: false });

    const pages = await listPages(db, owner, query({ project: "exp", chapter: "ch1", ranges: [{ from: 1, to: 2 }] }));
    expect(pages.every((p) => !p.busy)).toBe(true);
    const left = await db.query<{ n: number }>("select count(*)::int as n from batches");
    expect(left[0]?.n).toBe(0);
  });

  it("gives not_found for a project the actor does not own", async () => {
    const db = await open("pages_access");
    await project(db, "own");
    await addUser(db, "stranger");
    const error = await failure(listPages(db, { userId: "stranger", isAdmin: false }, query({ project: "own" })));
    expect(error.code).toBe("not_found");
  });
});

describe("setStatus", () => {
  it("returns the number of pages changed", async () => {
    const db = await open("pages_set");
    await project(db, "set");

    expect(await setStatus(db, owner, { project: "set", chapter: "ch1" }, "doing")).toBe(5);
    expect(await setStatus(db, owner, { project: "set", chapter: "ch1" }, "doing")).toBe(0);
    expect(await setStatus(db, owner, { project: "set", chapter: "ch2", ranges: [{ from: 2, to: 3 }] }, "done")).toBe(2);
    expect(await setStatus(db, owner, { project: "set" }, "done")).toBe(7);

    const done = await listPages(db, owner, query({ project: "set" }, { status: "done" }));
    expect(done).toHaveLength(9);
  });

  it("rejects an unknown status and changes nothing", async () => {
    const db = await open("pages_set_bad");
    await project(db, "bad");

    const error = await failure(setStatus(db, owner, { project: "bad" }, "nope"));
    expect(error.code).toBe("invalid");
    const todo = await listPages(db, owner, query({ project: "bad" }, { status: "todo" }));
    expect(todo).toHaveLength(9);
  });

  it("gives not_found to a project the actor does not own", async () => {
    const db = await open("pages_set_access");
    await project(db, "mine");
    await addUser(db, "stranger");
    const error = await failure(setStatus(db, { userId: "stranger", isAdmin: false }, { project: "mine" }, "done"));
    expect(error.code).toBe("not_found");
  });
});
