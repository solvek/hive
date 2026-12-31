import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/core/types.js";
import type { ProjectDefinition } from "../src/services/contract.js";
import { defineProject } from "../src/services/define.js";
import { setPaused } from "../src/services/manage.js";
import type { View, WebVariables } from "../src/web/contract.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { projectsWords } from "../src/web/i18n/projects.js";
import { projectListRoutes } from "../src/web/pages/projects/list.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const APP_URL = "http://localhost:8787";
const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const newcomer: Actor = { userId: "newcomer", isAdmin: false };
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

const other: ProjectDefinition = {
  project: "other",
  name: "Stranger Project",
  statuses: ["todo", "done"],
  chapters: [{ key: "only", name: "Only chapter", pages: 1 }],
};

let db: TestDb;
let app: Hono<{ Variables: WebVariables }>;
let who: Actor | undefined;
let lang: Lang = "en";

beforeAll(async () => {
  db = await testDb("projects_list");
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "newcomer");
  await addUser(db, "root", true);
  await defineProject(db, owner, book);
  await defineProject(db, stranger, other);

  app = new Hono<{ Variables: WebVariables }>();
  app.use(async (c, next) => {
    c.set("db", db);
    const view: View = { lang, theme: "auto" };
    c.set("view", who === undefined ? view : { ...view, actor: { ...who, email: `${who.userId}@example.com` } });
    await next();
  });
  app.route("/", projectListRoutes());
});

afterAll(async () => {
  await db.close();
});

/** Sets who the next request is made by; undefined means nobody is signed in. */
function asActor(actor: Actor | undefined): void {
  who = actor;
}

async function get(path: string) {
  return app.request(`${APP_URL}${path}`);
}

describe("project list page", () => {
  it("lists own projects with their numbers, priority and paused mark", async () => {
    asActor(owner);
    await setPaused(db, owner, "book", true);
    const response = await get("/projects");
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('href="/projects/book"');
    expect(html).toContain("The Book");
    expect(html).toContain(projectsWords.en.priorityHigh);
    expect(html).toContain(projectsWords.en.paused);
    expect(html).toContain('<td class="num">6</td>');
    expect(html).toMatch(/<\/h2><progress /);
    expect(html).not.toContain("Stranger Project");
    await setPaused(db, owner, "book", false);
  });

  it("shows a note when the user has no projects", async () => {
    asActor(newcomer);
    const html = await (await get("/projects")).text();
    expect(html).toContain(projectsWords.en.empty);
    expect(html).not.toContain("<section>");
  });

  it("lets the admin see another owner's projects with ?owner=", async () => {
    asActor(root);
    const response = await get("/projects?owner=owner");
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("The Book");
    expect(html).not.toContain("Stranger Project");
  });

  it("answers 403 when a user asks for another owner's projects", async () => {
    asActor(stranger);
    const response = await get("/projects?owner=owner");
    const html = await response.text();
    expect(response.status).toBe(403);
    expect(html).toContain(projectsWords.en.forbidden);
    expect(html).not.toContain("The Book");
  });

  it("answers 400 to an empty owner", async () => {
    asActor(root);
    const response = await get("/projects?owner=");
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(projectsWords.en.badOwner);
  });

  it("redirects a visitor who is not signed in to the login page", async () => {
    asActor(undefined);
    const response = await get("/projects");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("shows the title and the note of the page language", async () => {
    asActor(owner);
    for (const code of LANGS) {
      lang = code;
      const html = await (await get("/projects")).text();
      expect(html).toContain(projectsWords[code].title);
      expect(html).toContain(projectsWords[code].priorityHigh);
    }
    lang = "en";
  });
});
