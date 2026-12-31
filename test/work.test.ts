import { afterAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Range } from "../src/core/ranges.js";
import type { Actor, Ref, SessionInfo } from "../src/core/types.js";
import type {
  ClaimRequest,
  Claimed,
  ProjectDefinition,
} from "../src/services/contract.js";
import { defineProject } from "../src/services/define.js";
import { claim, expireBatches, keep, release } from "../src/services/work.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const opened: TestDb[] = [];
const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const admin: Actor = { userId: "admin", isAdmin: true };
const session: SessionInfo = {
  name: "s1",
  harness: "cli",
  version: "1.0",
  attrs: { host: "a" },
};

const book: ProjectDefinition = {
  project: "book",
  name: "The Book",
  statuses: ["todo", "doing", "done"],
  chapters: [
    { key: "a", pages: 4, priority: 0 },
    { key: "c", pages: 30 },
    { key: "b", pages: 5 },
    { key: "z", pages: 3, priority: 2 },
  ],
};

async function open(
  name: string,
  definition: ProjectDefinition = book,
): Promise<TestDb> {
  const db = await testDb(name);
  opened.push(db);
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "admin");
  await defineProject(db, owner, definition);
  return db;
}

afterAll(async () => {
  await Promise.all(opened.map((db) => db.close()));
});

async function failure(promise: Promise<unknown>): Promise<HiveError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HiveError) return error;
    throw error;
  }
  throw new Error("expected a HiveError");
}

const chapter = (key: string): Ref => ({ project: "book", chapter: key });
const pagesOf = (key: string, ...ranges: Range[]): Ref => ({
  project: "book",
  chapter: key,
  ranges,
});

async function take(
  db: TestDb,
  request: Omit<ClaimRequest, "session">,
): Promise<Claimed> {
  const claimed = await claim(db, owner, { ...request, session });
  if (claimed === null) throw new Error("expected pages");
  return claimed;
}

function numbers(ranges: readonly Range[]): number[] {
  return ranges.flatMap((r) =>
    Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i),
  );
}

/** A batch reference without the number of its claim: just the pages. */
const taken = (batch: string): string => batch.replace(/#\d+$/, "");

async function expire(db: TestDb, batch: string): Promise<void> {
  await db.query(
    "update batches set expires_at = now() - interval '1 minute' where ref = $1",
    [batch],
  );
}

async function batchCount(db: TestDb): Promise<number> {
  const rows = await db.query<{ n: number }>(
    "select count(*) as n from batches",
  );
  return rows[0]?.n ?? -1;
}

async function busy(db: TestDb): Promise<number> {
  const rows = await db.query<{ n: number }>(
    "select count(*) as n from pages where batch_id is not null",
  );
  return rows[0]?.n ?? -1;
}

async function statuses(db: TestDb, key: string): Promise<number[]> {
  const rows = await db.query<{ status: number }>(
    `select p.status from pages p join chapters c on c.id = p.chapter_id
     where c.key = $1 order by p.number`,
    [key],
  );
  return rows.map((row) => row.status);
}

async function pageAttrs(db: TestDb): Promise<string[]> {
  const rows = await db.query<{ page: number; name: string; value: string }>(
    "select page, name, value from attributes order by page, name",
  );
  return rows.map((row) => `${String(row.page)}:${row.name}=${row.value}`);
}

describe("claim", () => {
  it("tries chapters by priority, then key, one chapter per batch", async () => {
    const db = await open("work_order");
    const batches: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const claimed = await claim(db, owner, {
        ref: { project: "book" },
        session,
      });
      batches.push(taken(claimed?.batch ?? "none"));
    }
    expect(batches).toEqual([
      "book-z-1-3",
      "book-b-1-5",
      "book-c-1-10",
      "book-c-11-20",
      "book-c-21-30",
      "book-a-1-4",
      "none",
    ]);
    expect(await batchCount(db)).toBe(6);
  });

  it("takes all free pages of the requested ranges", async () => {
    const db = await open("work_ranges");
    await take(db, { ref: chapter("c"), size: 2 });
    const claimed = await take(db, {
      ref: pagesOf("c", { from: 1, to: 14 }, { from: 20, to: 20 }),
    });
    expect(taken(claimed.batch)).toBe("book-c-3-14,20");
    expect(claimed.ranges).toEqual([
      { from: 3, to: 14 },
      { from: 20, to: 20 },
    ]);
    const sized = await take(db, {
      ref: pagesOf("c", { from: 21, to: 30 }),
      size: 3,
    });
    expect(taken(sized.batch)).toBe("book-c-21-23");
  });

  it("stores the session and expires in an hour", async () => {
    const db = await open("work_session");
    const claimed = await take(db, { ref: chapter("z") });
    const rows = await db.query<{
      harness: string;
      session_attrs: unknown;
      minutes: number;
    }>(
      `select harness, session_attrs,
              round(extract(epoch from expires_at - now()) / 60)::int as minutes from batches`,
    );
    expect(rows).toEqual([
      { harness: "cli", session_attrs: { host: "a" }, minutes: 60 },
    ]);
    expect(claimed.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 50 * 60_000,
    );
  });

  it("filters by status and minimum priority", async () => {
    const db = await open("work_filter");
    await db.query("update pages set status = 1 where number in (2, 3)");
    const byStatus = await take(db, { ref: chapter("b"), status: "doing" });
    expect(taken(byStatus.batch)).toBe("book-b-2-3");
    const urgent = await take(db, {
      ref: { project: "book" },
      minPriority: 2,
      status: "todo",
    });
    expect(taken(urgent.batch)).toBe("book-z-1");
    expect(
      await claim(db, owner, { ref: chapter("c"), minPriority: 2, session }),
    ).toBeNull();
  });

  it("never gives one page to two claims", async () => {
    const db = await open("work_race");
    const [first, second] = await Promise.all([
      take(db, { ref: chapter("c"), size: 10 }),
      take(db, { ref: chapter("c"), size: 10 }),
    ]);
    const all = [...numbers(first.ranges), ...numbers(second.ranges)];
    expect(new Set(all).size).toBe(all.length);
    expect(await busy(db)).toBe(all.length);
  });

  it("keeps a fragmented batch short enough to be stored", async () => {
    const db = await open("work_long", {
      ...book,
      chapters: [{ key: "l", pages: 3000 }],
    });
    const odd = Array.from({ length: 1500 }, (_, i) => ({
      from: 2 * i + 1,
      to: 2 * i + 1,
    }));
    const claimed = await take(db, { ref: pagesOf("l", ...odd) });
    expect(claimed.batch.length).toBeLessThanOrEqual(2000);
    expect(claimed.ranges.length).toBeGreaterThan(300);
    expect(await busy(db)).toBe(claimed.ranges.length);
  });

  it("starts no batch in a chapter that has nothing to give", async () => {
    const db = await open("work_untried");
    const number = (batch: string): number => Number(batch.split("#")[1]);
    // Every page of the urgent chapter z and of b is busy, and only c has a page "doing".
    await take(db, { ref: chapter("z") });
    const before = await take(db, { ref: chapter("b") });
    await db.query(
      "update pages set status = 1 where number = 7 and chapter_id = (select id from chapters where key = 'c')",
    );
    expect(await claim(db, owner, { ref: chapter("z"), session })).toBeNull();
    expect(await claim(db, owner, { ref: pagesOf("b", { from: 1, to: 5 }), session })).toBeNull();
    expect(await claim(db, owner, { ref: { project: "book" }, status: "done", session })).toBeNull();
    const after = await take(db, { ref: { project: "book" }, status: "doing" });
    expect(taken(after.batch)).toBe("book-c-7");
    // Batch numbers are never reused, so a batch that was inserted and deleted would leave a gap.
    expect(number(after.batch)).toBe(number(before.batch) + 1);
  });

  it("returns null and leaves no batch when nothing is free", async () => {
    const db = await open("work_none");
    await take(db, { ref: chapter("z") });
    expect(await claim(db, owner, { ref: chapter("z"), session })).toBeNull();
    expect(await batchCount(db)).toBe(1);
  });

  it("rejects strangers, unknown names and bad input", async () => {
    const db = await open("work_bad");
    const ref: Ref = { project: "book" };
    expect((await failure(claim(db, stranger, { ref, session }))).code).toBe(
      "not_found",
    );
    expect(
      (await failure(claim(db, owner, { ref: chapter("no"), session }))).code,
    ).toBe("not_found");
    expect(
      (await failure(claim(db, owner, { ref, status: "no", session }))).code,
    ).toBe("invalid");
    expect(
      (await failure(claim(db, owner, { ref, size: 0, session }))).code,
    ).toBe("invalid");
    const huge = pagesOf("c", { from: 1, to: 3_000_000_000 });
    expect((await failure(claim(db, owner, { ref: huge, session }))).code).toBe(
      "invalid",
    );
    expect(await batchCount(db)).toBe(0);
    expect(taken((await claim(db, admin, { ref, session }))?.batch ?? "")).toBe(
      "book-z-1-3",
    );
  });

  it("throws paused for a paused project, while release still works", async () => {
    const db = await open("work_paused");
    const claimed = await take(db, { ref: chapter("z") });
    await db.query("update projects set paused = true");
    expect(
      (await failure(claim(db, owner, { ref: chapter("b"), session }))).code,
    ).toBe("paused");
    await release(db, owner, claimed.batch);
    expect(await busy(db)).toBe(0);
  });
});

describe("the next batch", () => {
  const other: ProjectDefinition = {
    project: "arch",
    name: "Archive",
    statuses: ["todo", "read", "done"],
    chapters: [{ key: "x", pages: 3, priority: 2 }],
  };

  async function next(db: TestDb, request: Omit<ClaimRequest, "session"> = {}): Promise<string> {
    const claimed = await claim(db, owner, { ...request, session });
    return claimed === null ? "none" : `${taken(claimed.batch)} ${claimed.status ?? "-"}`;
  }

  it("takes by priority over all own projects that are not paused", async () => {
    const db = await open("work_next");
    await defineProject(db, owner, other);
    await defineProject(db, stranger, { ...other, project: "alien" });
    await defineProject(db, owner, { ...other, project: "held", paused: true });
    const got = [await next(db), await next(db), await next(db), await next(db, { minPriority: 2 })];
    expect(got).toEqual(["arch-x-1-3 todo", "book-z-1-3 todo", "book-b-1-5 todo", "none"]);
  });

  it("gives pages of one status and leaves finished ones out", async () => {
    const db = await open("work_kind");
    await db.query(
      `update pages set status = case when number = 1 then 2 when number in (2, 4) then 1 else 0 end
       where chapter_id = (select id from chapters where key = 'b')`,
    );
    const b = chapter("b");
    expect(await next(db, { ref: b })).toBe("book-b-2,4 doing");
    expect(await next(db, { ref: b })).toBe("book-b-3,5 todo");
    expect(await next(db, { ref: b })).toBe("none");
    // Finished pages are still given when asked for.
    expect(await next(db, { ref: b, status: "done" })).toBe("book-b-1 -");
    await db.query("delete from batches");
    expect(await next(db, { ref: pagesOf("b", { from: 1, to: 5 }) })).toBe("book-b-1-5 -");
  });

  it("picks the kind of work by status across projects that have it", async () => {
    const db = await open("work_typed");
    await defineProject(db, owner, other);
    await db.query(
      `update pages set status = 1 where number = 2 and chapter_id = (select id from chapters where key = 'x')`,
    );
    expect(await next(db, { status: "read" })).toBe("arch-x-2 -");
    expect(await next(db, { status: "read" })).toBe("none");
    expect((await failure(claim(db, owner, { status: "no", session }))).code).toBe("invalid");
  });

  it("answers nothing free to a user without projects", async () => {
    const db = await open("work_empty");
    expect(await claim(db, stranger, { status: "todo", session })).toBeNull();
  });
});

describe("expiry and keep", () => {
  it("frees the pages of an expired batch and keep reports it", async () => {
    const db = await open("work_expiry");
    const old = await take(db, { ref: chapter("z") });
    const live = await take(db, { ref: chapter("b") });
    await expire(db, old.batch);
    await db.query(
      "update batches set expires_at = now() + interval '1 minute' where ref = $1",
      [live.batch],
    );

    expect(await keep(db, owner, [old.batch, live.batch])).toEqual({
      expired: [old.batch],
    });
    expect(await busy(db)).toBe(5);
    const rows = await db.query<{ minutes: number }>(
      "select round(extract(epoch from expires_at - now()) / 60)::int as minutes from batches",
    );
    expect(rows).toEqual([{ minutes: 60 }]);
    expect(taken((await take(db, { ref: chapter("z") })).batch)).toBe(taken(old.batch));
  });

  it("claim takes the pages of an expired batch", async () => {
    const db = await open("work_reclaim");
    const old = await take(db, { ref: chapter("z") });
    await expire(db, old.batch);
    expect(taken((await take(db, { ref: chapter("z") })).batch)).toBe(taken(old.batch));
    expect(await batchCount(db)).toBe(1);
  });

  it("expireBatches deletes only expired batches", async () => {
    const db = await open("work_expire");
    const old = await take(db, { ref: chapter("z") });
    await take(db, { ref: chapter("b") });
    await expire(db, old.batch);
    await expireBatches(db);
    expect(await batchCount(db)).toBe(1);
  });

  it("does not extend the batch of another user", async () => {
    const db = await open("work_foreign");
    const claimed = await take(db, { ref: chapter("z") });
    expect(await keep(db, stranger, [claimed.batch])).toEqual({
      expired: [claimed.batch],
    });
  });
});

describe("release", () => {
  it("sets status and attributes per range, only on pages of the batch", async () => {
    const db = await open("work_release");
    const claimed = await take(db, { ref: pagesOf("c", { from: 1, to: 6 }) });
    await db.query(
      `insert into attributes (project_id, chapter_id, page, name, value)
       select project_id, id, 1, 'note', 'old' from chapters where key = 'c'`,
    );
    await release(db, owner, claimed.batch, [
      {
        ranges: [{ from: 1, to: 2 }],
        status: "done",
        attrs: { note: null, by: "bee" },
      },
      { ranges: [{ from: 5, to: 30 }], status: "doing", attrs: { by: "wasp" } },
    ]);
    expect((await statuses(db, "c")).slice(0, 8)).toEqual([
      2, 2, 0, 0, 1, 1, 0, 0,
    ]);
    expect(await pageAttrs(db)).toEqual([
      "1:by=bee",
      "2:by=bee",
      "5:by=wasp",
      "6:by=wasp",
    ]);
    expect(await busy(db)).toBe(0);
    expect(await batchCount(db)).toBe(0);
  });

  it("overwrites an existing attribute", async () => {
    const db = await open("work_overwrite");
    for (const value of ["one", "two"]) {
      const claimed = await take(db, { ref: pagesOf("c", { from: 1, to: 1 }) });
      await release(db, owner, claimed.batch, [
        { ranges: claimed.ranges, attrs: { note: value } },
      ]);
    }
    expect(await pageAttrs(db)).toEqual(["1:note=two"]);
  });

  it("is not_found for another user, an expired batch and a released one", async () => {
    const db = await open("work_missing");
    const claimed = await take(db, { ref: chapter("z") });
    expect((await failure(release(db, stranger, claimed.batch))).code).toBe(
      "not_found",
    );
    expect((await failure(release(db, admin, claimed.batch))).code).toBe(
      "not_found",
    );
    await release(db, owner, claimed.batch);
    expect((await failure(release(db, owner, claimed.batch))).code).toBe(
      "not_found",
    );
    const old = await take(db, { ref: chapter("z") });
    await expire(db, old.batch);
    expect((await failure(release(db, owner, old.batch))).code).toBe(
      "not_found",
    );
  });

  it("changes nothing when an update is invalid", async () => {
    const db = await open("work_rollback");
    const claimed = await take(db, { ref: chapter("z") });
    const error = await failure(
      release(db, owner, claimed.batch, [
        { ranges: claimed.ranges, status: "done" },
        { ranges: claimed.ranges, status: "nope" },
      ]),
    );
    expect(error.code).toBe("invalid");
    expect(await statuses(db, "z")).toEqual([0, 0, 0]);
    expect(await busy(db)).toBe(3);
    const empty = [{ ranges: claimed.ranges, attrs: { "": "x" } }];
    expect((await failure(release(db, owner, claimed.batch, empty))).code).toBe(
      "invalid",
    );
  });
});

describe("several final statuses", () => {
  const definition: ProjectDefinition = {
    project: "book",
    name: "The Book",
    statuses: ["todo", "duplicate", "check", "done"],
    final: ["duplicate", "done"],
    chapters: [{ key: "a", pages: 6 }],
  };

  async function marked(name: string): Promise<TestDb> {
    const db = await open(name, definition);
    await db.query("update pages set status = 1 where number <= 2"); // duplicate
    await db.query("update pages set status = 2 where number = 3"); // check
    await db.query("update pages set status = 3 where number = 4"); // done
    return db;
  }

  it("are not given out unasked", async () => {
    const db = await marked("final_unasked");
    const first = await take(db, {});
    expect(first.status).toBe("check");
    const second = await take(db, {});
    expect(second.status).toBe("todo");
    expect(await claim(db, owner, { session })).toBeNull();
    expect(await busy(db)).toBe(3);
  });

  it("are given when the status is named", async () => {
    const db = await marked("final_named_claim");
    await take(db, { status: "duplicate" });
    expect(await busy(db)).toBe(2);
  });
});
