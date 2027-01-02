import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Actor, Ref } from "../src/core/types.js";
import * as services from "../src/services/index.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const { claim, defineProject, getAttrs, listPages, release, setAttrs, setStatus } = services;

const owner: Actor = { userId: "owner", isAdmin: false };
const session = { name: "s", harness: "cli", version: "1", attrs: {} };

let db: TestDb;

beforeAll(async () => {
  db = await testDb("checkpoint");
  await addUser(db, "owner");
});

afterAll(async () => {
  await db.close();
});

async function project(key: string): Promise<void> {
  await defineProject(db, owner, {
    project: key,
    name: "The Book",
    statuses: ["todo", "done"],
    chapters: [{ key: "ch1", pages: 3 }],
  });
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HiveError) return error.code;
    throw error;
  }
  return "ok";
}

/** Resolves once another connection waits for a lock in a statement that starts like this. */
async function blocked(statement: string): Promise<void> {
  for (;;) {
    const rows = await db.query(
      "select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like $1",
      [`${statement}%`],
    );
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

it("exports every service", () => {
  expect(Object.keys(services).sort()).toEqual([
    "applyChanges", "claim", "countProjects", "defineProject", "deleteProject", "expireBatches", "findProject", "getAttrs", "getProject",
    "getTrend",
    "keep", "listBatches", "listChapters", "listEndedBatches", "listPages", "listProjects", "release", "setAttrs", "setPaused",
    "setPriority", "setStatus",
  ]);
});

describe("page numbers no chapter can hold", () => {
  const huge = (key: string): Ref => ({ project: key, chapter: "ch1", ranges: [{ from: 3_000_000_000, to: 3_000_000_000 }] });

  it("are invalid for every service that takes ranges", async () => {
    await project("hu");
    expect(await code(listPages(db, owner, { ref: huge("hu") }))).toBe("invalid");
    expect(await code(setStatus(db, owner, huge("hu"), "done"))).toBe("invalid");
    expect(await code(getAttrs(db, owner, huge("hu"), "*"))).toBe("invalid");
    expect(await code(setAttrs(db, owner, huge("hu"), { a: "b" }))).toBe("invalid");
    expect(await code(claim(db, owner, { ref: huge("hu"), session }))).toBe("invalid");
  });
});

describe("unknown chapter", () => {
  it("is not_found for listing pages and setting status, not an empty result", async () => {
    await project("uch");
    const ref: Ref = { project: "uch", chapter: "nope" };
    expect(await code(listPages(db, owner, { ref }))).toBe("not_found");
    expect(await code(setStatus(db, owner, ref, "done"))).toBe("not_found");
  });
});

describe("release attributes", () => {
  it("follows the same name rules as setAttrs", async () => {
    await project("rel");
    const claimed = await claim(db, owner, { ref: { project: "rel" }, session });
    if (claimed === null) throw new Error("expected pages");
    const updates = [{ ranges: claimed.ranges, attrs: { ["a".repeat(201)]: "x" } }];
    expect(await code(release(db, owner, claimed.batch, updates))).toBe("invalid");
  });
});

describe("concurrent defineProject", () => {
  it("reports a key taken meanwhile as conflict", async () => {
    let second: Promise<string> = Promise.resolve("not started");
    await db.tx(async (tx) => {
      await tx.query("insert into projects (owner_id, key, name) values ('owner', 'race', 'First')");
      second = code(defineProject(db, owner, { project: "race", name: "Second", statuses: ["todo"] }));
      await blocked("insert into projects");
    });
    expect(await second).toBe("conflict");
  });

  it("waits for another change of the project before adding a chapter", async () => {
    await project("add");
    let second: Promise<string> = Promise.resolve("not started");
    await db.tx(async (tx) => {
      await tx.query("select id from projects where key = 'add' for no key update");
      await tx.query(
        `insert into chapters (project_id, key, name, page_count)
         select id, 'ch2', 'ch2', 2 from projects where key = 'add'`,
      );
      second = code(defineProject(db, owner, { project: "add", chapters: [{ key: "ch2", pages: 2 }] }));
      await blocked("select id from projects where id");
    });
    expect(await second).toBe("ok");
  });
});
