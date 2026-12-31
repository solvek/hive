import { APIError } from "better-auth/api";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { getActor } from "../src/auth/actor.js";
import { type Auth, createAuth } from "../src/auth/config.js";
import { defineProject } from "../src/services/define.js";
import { type View, type WebVariables } from "../src/web/contract.js";
import { usersWords } from "../src/web/i18n/users.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { adminRoutes } from "../src/web/pages/admin/routes.js";
import { type TestDb, testDb } from "./helpers/db.js";

const APP_URL = "http://localhost:8787";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };

let db: TestDb;
let pool: pg.Pool;
let auth: Auth;
let app: Hono<{ Variables: WebVariables }>;
let lang: Lang = "en";

beforeAll(async () => {
  db = await testDb("admin");
  const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  pool = new pg.Pool({ connectionString: DATABASE_URL, options: "-c search_path=test_admin" });
  auth = createAuth(pool, env);
  app = new Hono<{ Variables: WebVariables }>();
  app.use(async (c, next) => {
    c.set("db", db);
    const actor = await getActor(auth, c.req.raw.headers);
    const view: View = { lang, theme: "auto" };
    c.set("view", actor === null ? view : { ...view, actor });
    await next();
  });
  app.route("/", adminRoutes(auth));
});

afterAll(async () => {
  await pool.end();
  await db.close();
});

async function addAccount(name: string, role: "user" | "admin" = "user") {
  const email = `${name}@example.com`;
  const password = `${name}-password-1`;
  const { user } = await auth.api.createUser({ body: { email, password, name, role } });
  return { id: user.id, email, password };
}

/** Signs in without the rate-limited handler; returns the cookie header of the session. */
async function signInCookie(email: string, password: string): Promise<string> {
  const { headers } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  return headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .join("; ");
}

async function canSignIn(email: string, password: string): Promise<boolean> {
  try {
    await auth.api.signInEmail({ body: { email, password } });
    return true;
  } catch (error) {
    if (error instanceof APIError) return false;
    throw error;
  }
}

/** A request as a browser sends it: a form POST carries the same origin unless told otherwise. */
function send(
  path: string,
  init: { form?: Record<string, string>; cookie?: string; origin?: string } = {},
) {
  const headers = new Headers();
  if (init.cookie !== undefined) headers.set("cookie", init.cookie);
  if (init.form !== undefined) {
    headers.set("content-type", "application/x-www-form-urlencoded");
    headers.set("origin", init.origin ?? APP_URL);
  }
  return app.request(`${APP_URL}${path}`, {
    method: init.form === undefined ? "GET" : "POST",
    headers,
    body: init.form === undefined ? null : new URLSearchParams(init.form).toString(),
  });
}

/** The password the page shows once: the only text inside <code>. */
function shownPassword(html: string): string {
  const match = /<code>([^<]+)<\/code>/.exec(html);
  return match?.[1] ?? "";
}

async function userRow(email: string): Promise<unknown[]> {
  return db.query('select id from "user" where email = $1', [email]);
}

describe("access", () => {
  it("sends a visitor without a session to sign in", async () => {
    const response = await send("/admin");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("answers 403 to a signed-in user who is not an admin", async () => {
    const user = await addAccount("ann");
    const cookie = await signInCookie(user.email, user.password);
    const page = await send("/admin", { cookie });
    expect(page.status).toBe(403);
    expect(await page.text()).toContain(usersWords.en.forbidden);

    const added = await send("/admin/users", { cookie, form: { email: "newcomer@example.com" } });
    expect(added.status).toBe(403);
    expect(await userRow("newcomer@example.com")).toEqual([]);

    const reset = await send(`/admin/users/${user.id}/reset`, { cookie, form: {} });
    expect(reset.status).toBe(403);
    expect((await send(`/admin/users/${user.id}/delete`, { cookie, form: {} })).status).toBe(403);
    expect(await userRow(user.email)).toHaveLength(1);
  });

  it("rejects a foreign origin and changes nothing", async () => {
    const admin = await addAccount("bea", "admin");
    const cookie = await signInCookie(admin.email, admin.password);
    const response = await send("/admin/users", {
      cookie,
      form: { email: "foreign@example.com" },
      origin: "https://example.org",
    });
    expect(response.status).toBe(403);
    expect(await userRow("foreign@example.com")).toEqual([]);
  });
});

describe("list", () => {
  it("links each user to their projects and names their count in the delete question", async () => {
    const admin = await addAccount("cara", "admin");
    const user = await addAccount("dora");
    await defineProject(db, { userId: user.id, isAdmin: false }, {
      project: "birds",
      name: "Birds",
      statuses: ["new"],
    });
    const cookie = await signInCookie(admin.email, admin.password);
    const response = await send("/admin", { cookie });
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain(`/projects?owner=${user.id}`);
    expect(html).toContain(`data-confirm="Delete ${user.email}? Their projects (1) are deleted too."`);
  });
});

describe("add", () => {
  it("shows a generated password once, and that password signs in", async () => {
    const admin = await addAccount("eli", "admin");
    const cookie = await signInCookie(admin.email, admin.password);
    const response = await send("/admin/users", { cookie, form: { email: "fay@example.com" } });
    const html = await response.text();
    expect(response.status).toBe(200);
    const password = shownPassword(html);
    expect(password).toMatch(/^[A-Za-z0-9]{16}$/);

    expect(await canSignIn("fay@example.com", password)).toBe(true);
    const again = await send("/admin", { cookie });
    expect(await again.text()).not.toContain(password);
  });

  it("rejects an address that is not an e-mail", async () => {
    const admin = await addAccount("gus", "admin");
    const cookie = await signInCookie(admin.email, admin.password);
    const response = await send("/admin/users", { cookie, form: { email: "not-an-address" } });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(usersWords.en.invalidEmail);
  });

  it("rejects an e-mail that is already taken", async () => {
    const admin = await addAccount("hal", "admin");
    const cookie = await signInCookie(admin.email, admin.password);
    const response = await send("/admin/users", { cookie, form: { email: admin.email } });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(usersWords.en.emailTaken);
  });

  it("shows the messages in the page language", async () => {
    const admin = await addAccount("ivo", "admin");
    const cookie = await signInCookie(admin.email, admin.password);
    for (const code of LANGS) {
      lang = code;
      const response = await send("/admin/users", { cookie, form: { email: "not-an-address" } });
      expect(await response.text()).toContain(usersWords[code].invalidEmail);
    }
    lang = "en";
  });
});

describe("delete", () => {
  it("does not delete an admin", async () => {
    const admin = await addAccount("jan", "admin");
    const cookie = await signInCookie(admin.email, admin.password);
    const response = await send(`/admin/users/${admin.id}/delete`, { cookie, form: {} });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(usersWords.en.adminCannotDelete);
    expect(await userRow(admin.email)).toHaveLength(1);
    expect(await canSignIn(admin.email, admin.password)).toBe(true);
  });

  it("deletes the user with their projects and ends their session", async () => {
    const admin = await addAccount("kim", "admin");
    const adminCookie = await signInCookie(admin.email, admin.password);
    const user = await addAccount("lee");
    const userCookie = await signInCookie(user.email, user.password);
    await defineProject(db, { userId: user.id, isAdmin: false }, {
      project: "cats",
      name: "Cats",
      statuses: ["new"],
    });

    const response = await send(`/admin/users/${user.id}/delete`, { cookie: adminCookie, form: {} });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/admin");
    expect(await userRow(user.email)).toEqual([]);
    expect(await db.query("select id from projects where owner_id = $1", [user.id])).toEqual([]);
    expect(await getActor(auth, new Headers({ cookie: userCookie }))).toBeNull();
  });

  it("answers 404 for a user that does not exist", async () => {
    const admin = await addAccount("moe", "admin");
    const cookie = await signInCookie(admin.email, admin.password);
    const response = await send("/admin/users/no-such-user/delete", { cookie, form: {} });
    expect(response.status).toBe(404);
    expect(await response.text()).toContain(usersWords.en.notFound);
  });
});

describe("reset", () => {
  it("shows a new password once, and the old one and the old session stop working", async () => {
    const admin = await addAccount("nina", "admin");
    const adminCookie = await signInCookie(admin.email, admin.password);
    const user = await addAccount("omar");
    const userCookie = await signInCookie(user.email, user.password);

    const response = await send(`/admin/users/${user.id}/reset`, { cookie: adminCookie, form: {} });
    const html = await response.text();
    expect(response.status).toBe(200);
    const password = shownPassword(html);
    expect(password).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(html).not.toContain(user.password);

    expect(await canSignIn(user.email, user.password)).toBe(false);
    expect(await canSignIn(user.email, password)).toBe(true);
    expect(await getActor(auth, new Headers({ cookie: userCookie }))).toBeNull();
  });

  it("answers 404 for a user that does not exist", async () => {
    const admin = await addAccount("pia", "admin");
    const cookie = await signInCookie(admin.email, admin.password);
    const response = await send("/admin/users/no-such-user/reset", { cookie, form: {} });
    expect(response.status).toBe(404);
  });
});

describe("user words", () => {
  it("uses no letters that only Russian uses in Ukrainian words", () => {
    for (const value of Object.values(usersWords.uk)) {
      expect(value).not.toMatch(/[ыэъё]/i);
    }
  });
});
