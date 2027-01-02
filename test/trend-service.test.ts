import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SLOT_MS, SLOTS } from "../src/core/trend.js";
import type { Actor, Ref, SessionInfo } from "../src/core/types.js";
import { applyChanges } from "../src/services/changes.js";
import { defineProject } from "../src/services/define.js";
import { deleteProject } from "../src/services/manage.js";
import { setStatus } from "../src/services/pages.js";
import { getTrend, recordTrend } from "../src/services/trend.js";
import { claim, release } from "../src/services/work.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const root: Actor = { userId: "root", isAdmin: true };
const session: SessionInfo = { name: "test", harness: "test", version: "1", attrs: {} };

const end = new Date("2030-01-02T12:00:00Z");
const ago = (slots: number): Date => new Date(end.getTime() - slots * SLOT_MS);

let db: TestDb;

const pages = (chapter: string, from: number, to: number): Ref => ({
  project: "book",
  chapter,
  ranges: [{ from, to }],
});

async function chapterId(key: string): Promise<number> {
  const [row] = await db.query<{ id: number }>("select id from chapters where key = $1", [key]);
  if (row === undefined) throw new Error(`no chapter ${key}`);
  return row.id;
}

interface Row {
  slot: Date;
  counts: number[];
}

async function rows(key: string): Promise<Row[]> {
  return db.query<Row>(
    `select h.slot, h.counts from chapter_trend h join chapters c on c.id = h.chapter_id
     where c.key = $1 order by h.slot`,
    [key],
  );
}

/** What the latest record of a chapter says. */
async function latest(key: string): Promise<number[] | undefined> {
  return (await rows(key)).at(-1)?.counts;
}

async function forget(): Promise<void> {
  await db.query("delete from chapter_trend");
}

async function put(key: string, slot: Date, counts: number[]): Promise<void> {
  await db.query("insert into chapter_trend (chapter_id, slot, counts) values ($1, $2, $3)", [
    await chapterId(key),
    slot,
    counts,
  ]);
}

beforeAll(async () => {
  db = await testDb("trend_service");
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "root", true);
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.query("delete from projects");
  await defineProject(db, owner, {
    project: "book",
    name: "The Book",
    statuses: ["todo", "doing", "done"],
    chapters: [
      { key: "a", name: "A", pages: 10 },
      { key: "b", name: "B", pages: 4 },
    ],
  });
});

describe("recording", () => {
  it("starts with a new chapter, in a half hour", async () => {
    const [row, ...others] = await rows("a");
    expect(others).toEqual([]);
    expect(row?.counts).toEqual([10, 0, 0]);
    expect((row?.slot.getTime() ?? 1) % SLOT_MS).toBe(0);
    expect(await latest("b")).toEqual([4, 0, 0]);
  });

  it("follows a status set in one call, for each chapter it changed", async () => {
    await applyChanges(db, owner, [
      { ref: pages("a", 1, 3), status: "done" },
      { ref: pages("a", 4, 4), status: "doing" },
      { ref: pages("b", 1, 4), status: "doing" },
    ]);
    expect(await latest("a")).toEqual([6, 1, 3]);
    expect(await latest("b")).toEqual([0, 4, 0]);
  });

  it("follows setStatus of a whole project", async () => {
    await setStatus(db, owner, { project: "book" }, "done");
    expect(await latest("a")).toEqual([0, 0, 10]);
    expect(await latest("b")).toEqual([0, 0, 4]);
  });

  it("writes nothing when no status changed", async () => {
    await forget();
    await setStatus(db, owner, pages("a", 1, 10), "todo");
    await applyChanges(db, owner, [{ ref: pages("a", 1, 2), attrs: { note: "x" } }]);
    expect(await rows("a")).toEqual([]);
  });

  it("writes nothing when the whole call is refused", async () => {
    await forget();
    const changes = [
      { ref: pages("a", 1, 3), status: "done" },
      { ref: pages("a", 4, 4), status: "lost" },
    ];
    await expect(applyChanges(db, owner, changes)).rejects.toThrow("lost");
    expect(await rows("a")).toEqual([]);
  });

  it("follows a release that sets statuses, completed or rejected", async () => {
    const first = await claim(db, owner, { ref: { project: "book", chapter: "a" }, size: 4, session });
    await release(db, owner, first?.batch ?? "", [{ ranges: [{ from: 1, to: 4 }], status: "done" }]);
    expect(await latest("a")).toEqual([6, 0, 4]);
    const second = await claim(db, owner, { ref: { project: "book", chapter: "a" }, size: 2, session });
    await release(db, owner, second?.batch ?? "", [{ ranges: [{ from: 5, to: 5 }], status: "doing" }], "no scan");
    expect(await latest("a")).toEqual([5, 1, 4]);
  });

  it("writes nothing for a release that changes no status", async () => {
    await forget();
    const held = await claim(db, owner, { ref: { project: "book", chapter: "a" }, size: 2, session });
    await release(db, owner, held?.batch ?? "", [{ ranges: [{ from: 1, to: 2 }], status: "todo" }]);
    expect(await rows("a")).toEqual([]);
  });

  it("follows a new page count and a new chapter, and forgets a deleted one", async () => {
    await defineProject(db, owner, { project: "book", chapters: [{ key: "a", pages: 12 }, { key: "c", pages: 3 }] });
    expect(await latest("a")).toEqual([12, 0, 0]);
    expect(await latest("c")).toEqual([3, 0, 0]);
    await defineProject(db, owner, { project: "book", chapters: [{ key: "c", delete: true }] });
    expect(await rows("c")).toEqual([]);
  });

  it("goes with its project", async () => {
    await deleteProject(db, owner, "book");
    expect(await db.query("select 1 from chapter_trend")).toEqual([]);
  });

  it("keeps one record for a half hour: the last state in it", async () => {
    await forget();
    const id = await chapterId("a");
    await recordTrend(db, [id], new Date(end.getTime() + 60_000));
    await db.query("update pages set status = 2 where chapter_id = $1 and number = 1", [id]);
    await recordTrend(db, [id, id], new Date(end.getTime() + 29 * 60_000));
    expect(await rows("a")).toEqual([{ slot: end, counts: [9, 0, 1] }]);
    await recordTrend(db, [id], new Date(end.getTime() + SLOT_MS));
    expect(await rows("a")).toHaveLength(2);
  });

  it("drops what is older than the day, but keeps the record the day starts from", async () => {
    await forget();
    for (const slots of [100, 60, 20]) await put("a", ago(slots), [slots, 0, 0]);
    await put("b", ago(100), [4, 0, 0]);
    await recordTrend(db, [await chapterId("a")], end);
    expect((await rows("a")).map((row) => row.slot)).toEqual([ago(60), ago(20), end]);
    // Another chapter is pruned when it changes itself.
    expect(await rows("b")).toHaveLength(1);
  });

  it("drops the older record when one stands at the very start of the day", async () => {
    await forget();
    for (const slots of [60, SLOTS - 1]) await put("a", ago(slots), [slots, 0, 0]);
    await recordTrend(db, [await chapterId("a")], end);
    expect((await rows("a")).map((row) => row.slot)).toEqual([ago(SLOTS - 1), end]);
  });

  it("never holds more than the day and one record before it", async () => {
    await forget();
    const id = await chapterId("b");
    for (let slots = 60; slots >= 0; slots--) await recordTrend(db, [id], ago(slots));
    expect(await rows("b")).toHaveLength(SLOTS);
  });

  it("counts both of two changes made at once", async () => {
    for (let number = 1; number <= 5; number++) {
      await Promise.all([
        setStatus(db, owner, pages("a", number, number), "done"),
        setStatus(db, owner, pages("a", number + 5, number + 5), "done"),
      ]);
      expect(await latest("a")).toEqual([10 - 2 * number, 0, 2 * number]);
    }
  });
});

describe("reading", () => {
  beforeEach(async () => {
    await forget();
    await put("a", ago(100), [10, 0, 0]);
    await put("a", ago(2), [7, 1, 2]);
    await put("b", ago(1), [0, 0, 4]);
  });

  it("gives the day of one chapter", async () => {
    const trend = await getTrend(db, owner, "book", { chapter: "a", now: new Date(end.getTime() + 60_000) });
    expect(trend.end).toEqual(end);
    expect(trend.statuses).toEqual([
      { name: "todo", final: false },
      { name: "doing", final: false },
      { name: "done", final: true },
    ]);
    expect(trend.points).toHaveLength(SLOTS);
    expect(trend.points[0]).toEqual([10, 0, 0]);
    expect(trend.points[45]).toEqual([7, 1, 2]);
  });

  it("adds up the chapters for the project", async () => {
    const trend = await getTrend(db, owner, "book", { now: end });
    expect(trend.points[45]).toEqual([7, 1, 2]);
    expect(trend.points[47]).toEqual([7, 1, 6]);
  });

  it("reads the current half hour by itself", async () => {
    await forget();
    await setStatus(db, owner, pages("a", 1, 1), "done");
    const trend = await getTrend(db, owner, "book", { chapter: "a" });
    expect(trend.end.getTime() % SLOT_MS).toBe(0);
    expect(trend.points.at(-1)).toEqual([9, 0, 1]);
  });

  it("is for the owner and the admin only", async () => {
    await expect(getTrend(db, stranger, "book")).rejects.toMatchObject({ code: "not_found" });
    await expect(getTrend(db, owner, "book", { chapter: "zz" })).rejects.toMatchObject({ code: "not_found" });
    await expect(getTrend(db, root, "book")).resolves.toBeDefined();
  });
});
