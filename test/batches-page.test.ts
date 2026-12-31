import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Actor, SessionInfo } from "../src/core/types.js";
import { listBatches } from "../src/services/batches.js";
import { defineProject } from "../src/services/define.js";
import { claim } from "../src/services/work.js";
import type { View, WebVariables } from "../src/web/contract.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { batchWords } from "../src/web/i18n/batches.js";
import { batchRoutes } from "../src/web/pages/batches/list.js";
import { fromNow } from "../src/web/pages/batches/time.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { cells } from "./helpers/html.js";
import { addUser } from "./helpers/user.js";

const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const admin: Actor = { userId: "root", isAdmin: true };
const session: SessionInfo = {
  name: "night <run>",
  harness: "claude-code",
  version: "2.1",
  attrs: { url: "https://example.org/chat/1" },
};

let db: TestDb;
let app: Hono<{ Variables: WebVariables }>;
let lang: Lang = "en";

beforeAll(async () => {
  db = await testDb("batches_page");
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "root", true);
  await defineProject(db, owner, {
    project: "book",
    name: "The Book",
    statuses: ["new", "read", "done"],
    chapters: [
      { key: "ch1", name: "First chapter", pages: 450, priority: 2 },
      { key: "ch2", name: "Second chapter", pages: 5 },
    ],
  });
  await defineProject(db, stranger, {
    project: "other",
    name: "Not yours",
    statuses: ["new", "done"],
    chapters: [{ key: "ch1", pages: 2 }],
  });
  // ch1: pages 401-403 and 405, one of them already read. ch2: taken by the admin, then ran out.
  await claim(db, owner, {
    ref: { project: "book", chapter: "ch1", ranges: [{ from: 401, to: 403 }, { from: 405, to: 405 }] },
    session,
  });
  await db.query("update pages set status = 1 where number = 402");
  await claim(db, admin, { ref: { project: "book", chapter: "ch2" }, size: 2, session: { ...session, name: "helper", attrs: {} } });
  await claim(db, stranger, { ref: { project: "other" }, session });

  app = new Hono<{ Variables: WebVariables }>();
  app.use(async (c, next) => {
    const userId = c.req.header("x-user");
    const view: View = { lang, theme: "auto" };
    const actor = userId === undefined ? undefined : { userId, isAdmin: userId === "root", email: `${userId}@example.com` };
    c.set("view", actor === undefined ? view : { ...view, actor });
    c.set("db", db);
    await next();
  });
  app.route("/", batchRoutes());
});

afterAll(async () => {
  await db.close();
});

function get(path: string, userId?: string): Promise<Response> {
  const headers: Record<string, string> = userId === undefined ? {} : { "x-user": userId };
  return Promise.resolve(app.request(`http://localhost${path}`, { headers }));
}

describe("the batches in work", () => {
  it("are those of the own projects, with their pages, statuses and session", async () => {
    const batches = await listBatches(db, owner);
    expect(batches.map((batch) => [batch.chapter.key, batch.session.name])).toEqual([
      ["ch1", "night <run>"],
      ["ch2", "helper"],
    ]);
    const [first, second] = batches;
    expect(first?.ranges).toEqual([{ from: 401, to: 403 }, { from: 405, to: 405 }]);
    expect(first?.statuses).toEqual([{ name: "new", pages: 3 }, { name: "read", pages: 1 }]);
    expect(first?.claimedBy).toBeUndefined();
    expect(second?.claimedBy).toBe("root@example.com");
    expect((first?.expiresAt.getTime() ?? 0) - (first?.keptAt.getTime() ?? 0)).toBe(3_600_000);
    expect(first?.claimedAt).toBeInstanceOf(Date);
  });

  it("are another owner's for an admin only", async () => {
    expect((await listBatches(db, admin, { ownerId: "stranger" })).map((batch) => batch.project.key)).toEqual(["other"]);
    await expect(listBatches(db, owner, { ownerId: "stranger" })).rejects.toThrow(HiveError);
  });

  it("leave out a batch that ran out", async () => {
    await db.query("update batches set expires_at = now() - interval '1 second' where session_name = 'helper'");
    expect((await listBatches(db, owner)).map((batch) => batch.chapter.key)).toEqual(["ch1"]);
  });
});

describe("the page of batches", () => {
  it("links the project, the chapter and the pages, and shows who holds them", async () => {
    const html = await (await get("/batches", "owner")).text();
    expect(html).toContain('href="/projects/book"');
    expect(html).toContain('href="/projects/book/ch1"');
    expect(html).toContain('href="/projects/book/ch1?offset=400#p401"');
    expect(html).toContain('href="/projects/book/ch1/405"');
    expect(html).toContain("night &lt;run&gt;");
    expect(html).toContain('href="https://example.org/chat/1"');
    expect(html).toContain("claude-code 2.1 · #");
    expect(html).toContain("new: 3, read: 1");
    expect(html).toContain("High");
    expect(html).not.toContain("Not yours");
    // A head and one batch in work; nothing has ended with this owner's knowledge but the one that ran out.
    expect(cells(html)).toHaveLength(4);
    expect(html).toContain("Expired");
  });

  it("has its words in every language", async () => {
    for (const code of LANGS) {
      lang = code;
      const html = await (await get("/batches", "owner")).text();
      for (const word of [batchWords[code].title, batchWords[code].active, batchWords[code].recent, batchWords[code].session]) {
        expect(html).toContain(word);
      }
    }
    lang = "en";
  });

  it("says when nothing is in work, refuses another owner and a signed-out visitor", async () => {
    await addUser(db, "idle");
    expect(await (await get("/batches", "idle")).text()).toContain("Nothing is in work right now.");
    expect((await get("/batches?owner=stranger", "owner")).status).toBe(403);
    expect((await get("/batches?owner=", "owner")).status).toBe(400);
    const signedOut = await get("/batches");
    expect(signedOut.headers.get("location")).toBe("/login");
    expect((await get("/work", "owner")).headers.get("location")).toBe("/batches");
  });
});

describe("time from now", () => {
  const now = new Date("2026-05-01T12:00:00Z");
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

  it("uses minutes, then hours, then days, in the page language", () => {
    expect(fromNow("en", at(-5), now)).toContain("5 min");
    expect(fromNow("en", at(-5), now)).toContain("ago");
    expect(fromNow("en", at(59), now)).toContain("in 59 min");
    expect(fromNow("en", at(-180), now)).toContain("3 hr");
    expect(fromNow("en", at(-3 * 24 * 60), now)).toContain("3 days");
    expect(fromNow("uk", at(-5), now)).toContain("5 хв");
    expect(fromNow("pl", at(-5), now)).toContain("5 min temu");
  });
});
