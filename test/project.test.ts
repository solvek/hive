import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { type Auth, createAuth } from "../src/auth/config.js";
import type { Actor } from "../src/core/types.js";
import type { View, WebVariables } from "../src/web/contract.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { projectWords } from "../src/web/i18n/project.js";
import { projectRoutes } from "../src/web/pages/projects/project.js";
import { defineProject } from "../src/services/define.js";
import type { ProjectDefinition } from "../src/services/contract.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const APP_URL = "http://localhost:8787";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };
const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const root: Actor = { userId: "root", isAdmin: true };

const book: ProjectDefinition = {
  project: "book",
  name: "The Book",
  statuses: ["todo", "done"],
  chapters: [
    { key: "ch1", name: "First chapter", pages: 4 },
    { key: "ch2", name: "Second chapter", pages: 2, priority: 2 },
  ],
};

let db: TestDb;
let pool: pg.Pool;
let auth: Auth;
let app: Hono<{ Variables: WebVariables }>;
let who: Actor | undefined;
let lang: Lang = "en";

beforeAll(async () => {
  db = await testDb("project");
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "root", true);
  await defineProject(db, owner, book);
  await db.query(
    `insert into attributes (project_id, chapter_id, page, name, value)
     select p.id, null, null, 'author', 'Ann Example' from projects p where p.key = 'book'`,
  );
  await db.query(
    `insert into attributes (project_id, chapter_id, page, name, value)
     select c.project_id, c.id, null, 'editor', 'Bob Example' from chapters c where c.key = 'ch1'`,
  );

  const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  pool = new pg.Pool({ connectionString: DATABASE_URL, options: "-c search_path=test_project" });
  auth = createAuth(pool, env);
  app = new Hono<{ Variables: WebVariables }>();
  app.use(async (c, next) => {
    c.set("db", db);
    const view: View = { lang, theme: "auto" };
    c.set("view", who === undefined ? view : { ...view, actor: { ...who, email: `${who.userId}@example.com` } });
    await next();
  });
  app.route("/", projectRoutes(auth));
});

afterAll(async () => {
  await pool.end();
  await db.close();
});

/** Sets who the next request is made by; undefined means nobody is signed in. */
function asActor(actor: Actor | undefined): void {
  who = actor;
}

async function post(path: string, form: Record<string, string> = {}, origin = APP_URL) {
  return app.request(`${APP_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams(form).toString(),
  });
}

async function get(path: string) {
  return app.request(`${APP_URL}${path}`);
}

async function projectPaused(): Promise<boolean> {
  const rows = await db.query<{ paused: boolean }>("select paused from projects where key = 'book'");
  return rows[0]?.paused ?? false;
}

async function chapterPriorities(): Promise<number[]> {
  const rows = await db.query<{ priority: number }>(
    "select priority from chapters order by key",
  );
  return rows.map((row) => row.priority);
}

describe("project page", () => {
  it("shows the progress, the chapters with their own progress and the attributes", async () => {
    asActor(owner);
    const response = await get("/projects/book");
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("<h1>The Book</h1>");
    expect(html).toContain("First chapter");
    expect(html).toContain("Second chapter");
    expect(html).toContain("Ann Example");
    expect(html).toContain("Bob Example");
    expect(html.match(/class="progress"/g)).toHaveLength(3);
  });

  it("charts the last day of the whole project, and of no chapter on its own", async () => {
    asActor(owner);
    const html = await (await get("/projects/book")).text();
    expect(html.match(/<section class="trend">/g)).toHaveLength(1);
    expect(html.indexOf('<section class="trend">')).toBeLessThan(html.indexOf("First chapter"));
    // 4 pages of one chapter and 2 of the other.
    expect(html).toContain('aria-label="todo: 6"');
    expect(html).toContain('aria-label="Completed: 0"');
  });

  it("has the controls under the title, the priority applying on choice", async () => {
    asActor(owner);
    const html = await (await get("/projects/book")).text();
    // The title, then the bar of completed pages, then the controls.
    expect(html).toMatch(/<\/h1><progress [^>]*>[^<]*<\/progress><div class="actions">/);
    expect(html).toMatch(/<\/h3><progress /);
    expect(html.indexOf('<div class="actions">')).toBeLessThan(html.indexOf('class="progress"'));
    expect(html).toContain('<select name="priority" data-submit="2">');
    expect(html).toContain('<noscript><button type="submit">Set priority of all chapters</button></noscript>');
    expect(html).not.toContain("Priority saved");
    expect(await (await get("/projects/book?saved=1")).text()).toContain('<p role="status">Priority saved</p>');
  });

  it("shows the words of the page language", async () => {
    asActor(owner);
    for (const code of LANGS) {
      lang = code;
      const html = await (await get("/projects/book")).text();
      expect(html).toContain(projectWords[code].attributes);
      expect(html).toContain(projectWords[code].chapters);
    }
    lang = "en";
  });

  it("shows a note when a chapter has no attributes", async () => {
    asActor(owner);
    const html = await (await get("/projects/book")).text();
    expect(html).toContain("No attributes.");
  });

  it("lets the admin see another owner's project", async () => {
    asActor(root);
    expect((await get("/projects/book")).status).toBe(200);
  });

  it("answers 404 to a stranger, and the page says the project is not found", async () => {
    asActor(stranger);
    const response = await get("/projects/book");
    expect(response.status).toBe(404);
    expect(await response.text()).toContain(projectWords.en.notFound);
  });

  it("answers 404 to a key that does not exist", async () => {
    asActor(owner);
    expect((await get("/projects/nope")).status).toBe(404);
  });

  it("answers 404 to a malformed key", async () => {
    asActor(owner);
    expect((await get("/projects/BAD-KEY")).status).toBe(404);
  });

  it("sends a visitor who is not signed in to the sign-in page", async () => {
    asActor(undefined);
    const response = await get("/projects/book");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });
});

describe("delete", () => {
  it("removes the project and redirects to the list", async () => {
    const scratch: ProjectDefinition = { project: "tmp", name: "Scratch", statuses: ["todo"], chapters: [{ key: "a", pages: 1 }] };
    await defineProject(db, owner, scratch);
    asActor(owner);
    const response = await post("/projects/tmp/delete");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/projects");
    const rows = await db.query<{ n: number }>("select count(*)::int as n from projects where key = 'tmp'");
    expect(rows[0]?.n).toBe(0);
  });

  it("a stranger gets 404 and the project stays", async () => {
    asActor(stranger);
    expect((await post("/projects/book/delete")).status).toBe(404);
    const rows = await db.query<{ n: number }>("select count(*)::int as n from projects where key = 'book'");
    expect(rows[0]?.n).toBe(1);
  });
});

describe("pause", () => {
  it("toggles the paused flag with each post", async () => {
    asActor(owner);
    expect(await projectPaused()).toBe(false);

    const first = await post("/projects/book/pause");
    expect(first.status).toBe(303);
    expect(first.headers.get("location")).toBe("/projects/book");
    expect(await projectPaused()).toBe(true);

    await post("/projects/book/pause");
    expect(await projectPaused()).toBe(false);
  });

  it("a stranger cannot pause the project", async () => {
    asActor(stranger);
    expect((await post("/projects/book/pause")).status).toBe(404);
    expect(await projectPaused()).toBe(false);
  });
});

describe("priority", () => {
  it("sets the priority of every chapter", async () => {
    asActor(owner);
    const response = await post("/projects/book/priority", { priority: "0" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/projects/book?saved=1");
    expect(await chapterPriorities()).toEqual([0, 0]);
  });

  it("rejects a value outside low, normal and high with the page and status 400", async () => {
    asActor(owner);
    await post("/projects/book/priority", { priority: "1" });
    const response = await post("/projects/book/priority", { priority: "9" });
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain('role="alert"');
    expect(html).toContain(projectWords.en.badPriority);
    expect(await chapterPriorities()).toEqual([1, 1]);
  });

  it("a stranger cannot change the priority", async () => {
    asActor(stranger);
    expect((await post("/projects/book/priority", { priority: "2" })).status).toBe(404);
    expect(await chapterPriorities()).toEqual([1, 1]);
  });
});

describe("forms from another origin", () => {
  it("are refused with 403", async () => {
    asActor(owner);
    expect((await post("/projects/book/pause", {}, "http://evil.example")).status).toBe(403);
    expect((await post("/projects/book/priority", { priority: "2" }, "http://evil.example")).status).toBe(403);
    expect((await post("/projects/book/delete", {}, "http://evil.example")).status).toBe(403);
    expect(await projectPaused()).toBe(false);
    expect(await chapterPriorities()).toEqual([1, 1]);
  });
});
