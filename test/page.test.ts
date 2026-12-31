import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor, SessionInfo } from "../src/core/types.js";
import { defineProject } from "../src/services/define.js";
import { setAttrs } from "../src/services/attrs.js";
import { claim } from "../src/services/work.js";
import type { View, WebVariables } from "../src/web/contract.js";
import { pageRoutes } from "../src/web/pages/projects/page.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const APP_URL = "http://localhost:8787";
const owner: Actor = { userId: "owner", isAdmin: false };
const session: SessionInfo = {
  name: "cli-session",
  harness: "claude-code",
  version: "2.1",
  attrs: { os: "linux" },
};

let db: TestDb;
let app: Hono<{ Variables: WebVariables }>;

beforeAll(async () => {
  db = await testDb("page");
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

  app = new Hono<{ Variables: WebVariables }>();
  app.use(async (c, next) => {
    // The test stands in for the app's sign-in: a header names the actor.
    const userId = c.req.header("x-user");
    const view: View = { lang: "en", theme: "auto" };
    c.set("view", userId === undefined ? view : { ...view, actor: { userId, isAdmin: false, email: `${userId}@example.com` } });
    c.set("db", db);
    await next();
  });
  app.route("/", pageRoutes());
});

afterAll(async () => {
  await db.close();
});

function get(path: string, userId?: string): Promise<Response> {
  const headers: Record<string, string> = userId === undefined ? {} : { "x-user": userId };
  return Promise.resolve(app.request(`${APP_URL}${path}`, { headers }));
}

describe("page details", () => {
  it("shows the number, status and work of a free page without a session block", async () => {
    const response = await get("/projects/book/ch1/4", "owner");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Page 4");
    expect(html).toContain("<dd>todo</dd>");
    expect(html).toContain("<dd>Free</dd>");
    expect(html).not.toContain("session-block");
    expect(html).not.toContain("Session name");
  });

  it("shows the session of a busy page with its name, harness, version and attributes", async () => {
    await claim(db, owner, {
      ref: { project: "book", chapter: "ch1", ranges: [{ from: 7, to: 7 }] },
      session,
    });
    const response = await get("/projects/book/ch1/7", "owner");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("<dd>In work</dd>");
    expect(html).toContain('class="session-block"');
    expect(html).toContain("<dd>cli-session</dd>");
    expect(html).toContain("<dd>claude-code</dd>");
    expect(html).toContain("<dd>2.1</dd>");
    expect(html).toContain("<th scope=\"row\">os</th>");
    expect(html).toContain("<td><div>linux</div></td>");
  });

  it("shows the attributes of the page", async () => {
    await setAttrs(db, owner, { project: "book", chapter: "ch2", ranges: [{ from: 2, to: 2 }] }, { title: "Intro" });
    const html = await (await get("/projects/book/ch2/2", "owner")).text();
    expect(html).toContain("<th scope=\"row\">title</th>");
    expect(html).toContain("<td><div>Intro</div></td>");
  });

  it("is 404 for a number outside the chapter or one that is not a number", async () => {
    expect((await get("/projects/book/ch2/6", "owner")).status).toBe(404);
    expect((await get("/projects/book/ch1/9999", "owner")).status).toBe(404);
    expect((await get("/projects/book/ch1/0", "owner")).status).toBe(404);
    expect((await get("/projects/book/ch1/abc", "owner")).status).toBe(404);
    expect((await get("/projects/book/ch1/1.5", "owner")).status).toBe(404);
  });

  it("is 404 for a stranger, a missing chapter or a bad key", async () => {
    expect((await get("/projects/book/ch1/4", "stranger")).status).toBe(404);
    expect((await get("/projects/book/nope/4", "owner")).status).toBe(404);
    expect((await get("/projects/BAD!/ch1/4", "owner")).status).toBe(404);
  });

  it("sends a visitor who is not signed in to the sign-in page", async () => {
    const response = await get("/projects/book/ch1/4");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });
});
