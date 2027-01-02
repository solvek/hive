import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { type Auth, createAuth } from "../src/auth/config.js";
import type { Actor, SessionInfo } from "../src/core/types.js";
import { applyChanges } from "../src/services/changes.js";
import { defineProject } from "../src/services/define.js";
import { setStatus } from "../src/services/pages.js";
import { claim } from "../src/services/work.js";
import type { View, WebVariables } from "../src/web/contract.js";
import { chapterWords } from "../src/web/i18n/chapter.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { chapterRoutes } from "../src/web/pages/projects/chapter.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const APP_URL = "http://localhost:8787";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };
const owner: Actor = { userId: "owner", isAdmin: false };
const session: SessionInfo = { name: "test", harness: "test", version: "1", attrs: {} };

let db: TestDb;
let pool: pg.Pool;
let auth: Auth;
let app: Hono<{ Variables: WebVariables }>;
let lang: Lang = "en";

beforeAll(async () => {
  db = await testDb("chapter");
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await defineProject(db, owner, {
    project: "book",
    name: "The Book",
    statuses: ["todo", "doing", "done"],
    chapters: [
      { key: "ch1", name: "First chapter", pages: 450, priority: 1 },
      { key: "ch2", name: "Second chapter", pages: 5, priority: 1 },
    ],
  });

  const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  pool = new pg.Pool({ connectionString: DATABASE_URL, options: "-c search_path=test_chapter" });
  auth = createAuth(pool, env);
  app = new Hono<{ Variables: WebVariables }>();
  app.use(async (c, next) => {
    // The test stands in for the app's sign-in: a header names the actor.
    const userId = c.req.header("x-user");
    const view: View = { lang, theme: "auto" };
    c.set("view", userId === undefined ? view : { ...view, actor: { userId, isAdmin: false, email: `${userId}@example.com` } });
    c.set("db", db);
    await next();
  });
  app.route("/", chapterRoutes(auth));
});

afterAll(async () => {
  await pool.end();
  await db.close();
});

function get(path: string, userId?: string): Promise<Response> {
  const headers: Record<string, string> = userId === undefined ? {} : { "x-user": userId };
  return Promise.resolve(app.request(`${APP_URL}${path}`, { headers }));
}

function post(
  path: string,
  form: Record<string, string>,
  { origin = APP_URL, userId = "owner" }: { origin?: string; userId?: string } = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(`${APP_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, "x-user": userId },
      body: new URLSearchParams(form).toString(),
    }),
  );
}

async function priorityOf(chapter: string): Promise<number> {
  const rows = await db.query<{ priority: number }>("select priority from chapters where key = $1", [chapter]);
  return rows[0]?.priority ?? -1;
}

describe("chapter page", () => {
  it("shows 200 of 450 and the next link", async () => {
    const html = await (await get("/projects/book/ch1", "owner")).text();
    expect(html).toContain("Pages 1-200 of 450");
    expect(html).toContain('href="/projects/book/ch1?offset=200"');
    expect(html).not.toContain("?offset=0");
  });

  it("pages in the middle link both ways, the last page only back", async () => {
    const middle = await (await get("/projects/book/ch1?offset=200", "owner")).text();
    expect(middle).toContain("Pages 201-400 of 450");
    expect(middle).toContain('href="/projects/book/ch1?offset=0"');
    expect(middle).toContain('href="/projects/book/ch1?offset=400"');

    const last = await (await get("/projects/book/ch1?offset=400", "owner")).text();
    expect(last).toContain("Pages 401-450 of 450");
    expect(last).toContain('href="/projects/book/ch1?offset=200"');
    expect(last).not.toContain("?offset=450");
  });

  it("reads a missing or non-numeric offset as the first page", async () => {
    const html = await (await get("/projects/book/ch1?offset=abc", "owner")).text();
    expect(html).toContain("Pages 1-200 of 450");
  });

  it("links each listed page to its own page", async () => {
    const html = await (await get("/projects/book/ch2", "owner")).text();
    for (const number of [1, 2, 3, 4, 5]) {
      expect(html).toContain(`href="/projects/book/ch2/${String(number)}"`);
    }
  });

  it("shows the progress block and the attributes of the chapter", async () => {
    const html = await (await get("/projects/book/ch2", "owner")).text();
    expect(html).toContain("<h2>Progress</h2>");
    expect(html).toMatch(/<\/h1><progress /);
    expect(html).toContain('<td class="num">5</td>');
    expect(html).toContain("<p>No attributes.</p>");
  });

  it("charts the last day of this chapter", async () => {
    await applyChanges(db, owner, [
      { ref: { project: "book", chapter: "ch2", ranges: [{ from: 5, to: 5 }] }, status: "done" },
    ]);
    const html = await (await get("/projects/book/ch2", "owner")).text();
    expect(html.match(/<section class="trend">/g)).toHaveLength(1);
    // One page of this chapter, whatever the others hold.
    expect(html).toContain('aria-label="Completed: 1"');
    expect(html).toContain('aria-label="todo: 4"');
    await setStatus(db, owner, { project: "book", chapter: "ch2" }, "todo");
  });

  it("priority can be changed", async () => {
    const response = await post("/projects/book/ch1/priority", { priority: "2" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/projects/book/ch1?saved=1");
    expect(await priorityOf("ch1")).toBe(2);

    const html = await (await get("/projects/book/ch1", "owner")).text();
    expect(html).toMatch(/value="2"\s+selected/);
    expect(html).toContain('<select name="priority" data-submit="2">');
    expect(await (await get("/projects/book/ch1?saved=1", "owner")).text()).toContain("Priority saved");
  });

  it("rejects a priority outside the list with the page and status 400", async () => {
    const response = await post("/projects/book/ch1/priority", { priority: "9" });
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain('role="alert"');
    expect(html).toContain("Choose a priority from the list.");
    expect(await priorityOf("ch1")).toBe(2);
  });

  it("marks busy pages", async () => {
    await claim(db, owner, {
      ref: { project: "book", chapter: "ch2", ranges: [{ from: 1, to: 2 }] },
      session,
    });
    const html = await (await get("/projects/book/ch2", "owner")).text();
    expect(html.split('<tr class="busy"').length - 1).toBe(2);
    expect(html.split("<td>In work</td>").length - 1).toBe(2);
    expect(html.split("<td>Free</td>").length - 1).toBe(3);
  });

  it("is not found for a stranger, a missing chapter or a bad key", async () => {
    expect((await get("/projects/book/ch1", "stranger")).status).toBe(404);
    expect((await get("/projects/book/nope", "owner")).status).toBe(404);
    expect((await get("/projects/BAD!/ch1", "owner")).status).toBe(404);
    const stranger = await post("/projects/book/ch1/priority", { priority: "0" }, { userId: "stranger" });
    expect(stranger.status).toBe(404);
    expect(await priorityOf("ch1")).toBe(2);
  });

  it("sends a signed-out visitor to sign in", async () => {
    const response = await get("/projects/book/ch1");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("refuses a form posted from another origin", async () => {
    const response = await post("/projects/book/ch1/priority", { priority: "1" }, { origin: "http://evil.example" });
    expect(response.status).toBe(403);
  });

  it("labels the page in every language", async () => {
    for (const code of LANGS) {
      lang = code;
      const html = await (await get("/projects/book/ch1", "owner")).text();
      expect(html).toContain(chapterWords[code].savePriority);
      expect(html).toContain(chapterWords[code].pages);
    }
    lang = "en";
  });
});
