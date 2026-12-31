import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { getActor } from "../src/auth/actor.js";
import { type Auth, createAuth } from "../src/auth/config.js";
import { NAV_PATHS } from "../src/web/components/layout.js";
import type { View, WebVariables } from "../src/web/contract.js";
import { accountWords } from "../src/web/i18n/account.js";
import { copyWords } from "../src/web/i18n/copy.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { accountRoutes } from "../src/web/pages/account/routes.js";
import { type TestDb, testDb } from "./helpers/db.js";

const APP_URL = "http://localhost:8787";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };

let db: TestDb;
let pool: pg.Pool;
let auth: Auth;
let app: Hono<{ Variables: WebVariables }>;
let lang: Lang = "en";
let visitors = 0;

beforeAll(async () => {
  db = await testDb("account");
  const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  pool = new pg.Pool({ connectionString: DATABASE_URL, options: "-c search_path=test_account" });
  auth = createAuth(pool, env);
  app = new Hono<{ Variables: WebVariables }>();
  app.use(async (c, next) => {
    const actor = await getActor(auth, c.req.raw.headers);
    const view: View = { lang, theme: "auto" };
    c.set("db", db);
    c.set("view", actor === null ? view : { ...view, actor });
    await next();
  });
  app.route("/", accountRoutes(auth));
});

afterAll(async () => {
  await pool.end();
  await db.close();
});

async function addAccount(name: string): Promise<{ email: string; password: string }> {
  const email = `${name}@example.com`;
  const password = `${name}-password-1`;
  await auth.api.createUser({ body: { email, password, name } });
  return { email, password };
}

/** A form POST as a browser sends it. Each call is a new address, so the rate limit stays out. */
async function post(path: string, form: Record<string, string>, extra: Record<string, string> = {}) {
  visitors += 1;
  return app.request(`${APP_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: APP_URL,
      "x-forwarded-for": `198.51.100.${String(visitors)}`,
      ...extra,
    },
    body: new URLSearchParams(form).toString(),
  });
}

function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .join("; ");
}

async function actorOf(cookie: string) {
  return getActor(auth, new Headers({ cookie }));
}

describe("sign in", () => {
  it("shows the form", async () => {
    const response = await app.request(`${APP_URL}/login`);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<form method="post" action="/login"');
    expect(html).toContain(accountWords.en.signIn);
  });

  it("shows an error for a wrong password, in the page language", async () => {
    const { email } = await addAccount("ann");
    for (const code of LANGS) {
      lang = code;
      const response = await post("/login", { email, password: "wrong-password" });
      expect(response.status).toBe(401);
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(await response.text()).toContain(accountWords[code].wrongCredentials);
    }
    lang = "en";
  });

  it("shows the same error for a form without the fields", async () => {
    const response = await post("/login", {});
    expect(response.status).toBe(401);
    expect(await response.text()).toContain(accountWords.en.wrongCredentials);
  });

  it("sets the cookie and redirects for the right password", async () => {
    const { email, password } = await addAccount("bob");
    const response = await post("/login", { email, password });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(NAV_PATHS.home);
    expect(await actorOf(cookieOf(response))).toMatchObject({ email });
  });

  it("says so after too many attempts", async () => {
    const extra = { "x-forwarded-for": "203.0.113.9" };
    const form = { email: "nobody@example.com", password: "wrong-password" };
    let response = await post("/login", form, extra);
    for (let attempt = 0; attempt < 5 && response.status !== 429; attempt += 1) {
      response = await post("/login", form, extra);
    }
    expect(response.status).toBe(429);
    expect(await response.text()).toContain(accountWords.en.tooManyAttempts);
  });

  it("rejects a foreign origin", async () => {
    const { email, password } = await addAccount("cid");
    const response = await post("/login", { email, password }, { origin: "https://example.org" });
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe("sign out", () => {
  it("ends the session and redirects to the sign-in page", async () => {
    const { email, password } = await addAccount("dee");
    const cookie = cookieOf(await post("/login", { email, password }));
    const response = await post(NAV_PATHS.signOut, {}, { cookie });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
    expect(response.headers.getSetCookie().join()).toContain("Max-Age=0");
    expect(await actorOf(cookie)).toBeNull();
  });

  it("rejects a foreign origin and keeps the session", async () => {
    const { email, password } = await addAccount("eli");
    const cookie = cookieOf(await post("/login", { email, password }));
    const response = await post("/logout", {}, { cookie, origin: "https://example.org" });
    expect(response.status).toBe(403);
    expect(await actorOf(cookie)).not.toBeNull();
  });
});

describe("change password", () => {
  async function signedIn(name: string) {
    const account = await addAccount(name);
    const cookie = cookieOf(await post("/login", account));
    return { ...account, cookie };
  }

  function change(cookie: string, current: string, next: string, repeat = next) {
    return post(NAV_PATHS.account, { current, next, repeat }, { cookie });
  }

  it("needs a session", async () => {
    const page = await app.request(`${APP_URL}/password`);
    expect(page.status).toBe(303);
    expect(page.headers.get("location")).toBe("/login");
    const response = await change("", "old-password-1", "new-password-1");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("shows the form to a signed-in user", async () => {
    const { cookie } = await signedIn("fay");
    const response = await app.request(`${APP_URL}/password`, { headers: { cookie } });
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<form method="post" action="/password"');
    expect(html).not.toContain(accountWords.en.changed);
  });

  it("shows the MCP address of the site with a copy button, in the page language", async () => {
    const { cookie } = await signedIn("ula");
    for (const code of LANGS) {
      lang = code;
      const html = await (await app.request(`${APP_URL}/password`, { headers: { cookie } })).text();
      expect(html).toContain(`<code>${APP_URL}/mcp</code>`);
      expect(html).toContain(`data-copy="${APP_URL}/mcp"`);
      expect(html).toContain(accountWords[code].mcpTitle);
      expect(html).toContain(`aria-label="${copyWords[code].copy}" title="${copyWords[code].copy}"`);
    }
    lang = "en";
  });

  it("accepts the new password and not the old one, and ends other sessions", async () => {
    const { email, password, cookie } = await signedIn("gil");
    const other = cookieOf(await post("/login", { email, password }));
    const response = await change(cookie, password, "gil-password-2");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/password?changed=1");
    expect(await actorOf(cookieOf(response))).toMatchObject({ email });
    expect(await actorOf(other)).toBeNull();
    expect((await post("/login", { email, password })).status).toBe(401);
    expect((await post("/login", { email, password: "gil-password-2" })).status).toBe(303);

    const headers = { cookie: cookieOf(response) };
    const done = await app.request(`${APP_URL}/password?changed=1`, { headers });
    expect(await done.text()).toContain(accountWords.en.changed);
  });

  it("shows why a new password is rejected and keeps the old one", async () => {
    const { email, password, cookie } = await signedIn("hal");
    const cases = [
      { response: await change(cookie, "wrong-password", "hal-password-2"), error: "wrongPassword" },
      { response: await change(cookie, password, "short"), error: "badLength" },
      { response: await change(cookie, password, "x".repeat(129)), error: "badLength" },
      { response: await change(cookie, password, "hal-password-2", "hal-password-3"), error: "mismatch" },
    ] as const;
    for (const { response, error } of cases) {
      expect(response.status).toBe(400);
      expect(await response.text()).toContain(accountWords.en[error]);
    }
    expect((await post("/login", { email, password })).status).toBe(303);
  });

  async function guess(cookie: string, times: number): Promise<number[]> {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < times; attempt += 1) {
      statuses.push((await change(cookie, "wrong-password", "guessed-password-2")).status);
    }
    return statuses;
  }

  it("refuses a sixth try after five wrong passwords, in the page language", async () => {
    const { email, password, cookie } = await signedIn("jan");
    expect(await guess(cookie, 5)).toEqual([400, 400, 400, 400, 400]);
    for (const code of LANGS) {
      lang = code;
      const response = await change(cookie, "wrong-password", "jan-password-2");
      expect(response.status).toBe(429);
      expect(await response.text()).toContain(accountWords[code].tooManyGuesses);
    }
    lang = "en";
    // The right password is refused too, or the answer would still tell it apart.
    expect((await change(cookie, password, "jan-password-2")).status).toBe(429);
    expect((await post("/login", { email, password })).status).toBe(303);
  });

  it("counts for the user, not for the session, and not for others", async () => {
    const { email, password, cookie } = await signedIn("kim");
    const second = cookieOf(await post("/login", { email, password }));
    const other = await signedIn("lee");
    await guess(cookie, 5);
    expect(await guess(second, 1)).toEqual([429]);
    expect(await guess(other.cookie, 1)).toEqual([400]);
  });

  it("starts counting again after the right password", async () => {
    const { password, cookie } = await signedIn("max");
    await guess(cookie, 4);
    const response = await change(cookie, password, "max-password-2");
    expect(response.status).toBe(303);
    expect(await guess(cookieOf(response), 6)).toEqual([400, 400, 400, 400, 400, 429]);
  });

  it("lets the user try again 15 minutes after the fifth wrong password", async () => {
    const { password, cookie } = await signedIn("ned");
    await guess(cookie, 5);
    const age = (minutes: number) =>
      db.query(
        `update "rateLimit" set "lastRequest" = "lastRequest" - $1::bigint where key like 'password:%'`,
        [minutes * 60_000],
      );
    await age(14);
    expect(await guess(cookie, 1)).toEqual([429]);
    await age(1);
    expect((await change(cookie, password, "ned-password-2")).status).toBe(303);
  });

  it("does not let parallel tries pass the limit", async () => {
    const { cookie } = await signedIn("oda");
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => change(cookie, "wrong-password", "oda-password-2")),
    );
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429, 429, 429]);
  });

  it("does not count a form that never reaches the password check", async () => {
    const { password, cookie } = await signedIn("pia");
    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect((await change(cookie, password, "short")).status).toBe(400);
    }
    expect((await change(cookie, password, "pia-password-2")).status).toBe(303);
  });

  it("rejects a foreign origin", async () => {
    const { email, password, cookie } = await signedIn("ivy");
    const form = { current: password, next: "ivy-password-2", repeat: "ivy-password-2" };
    const response = await post("/password", form, { cookie, origin: "https://example.org" });
    expect(response.status).toBe(403);
    expect((await post("/login", { email, password })).status).toBe(303);
  });
});

describe("account words", () => {
  it("uses no letters that only Russian uses in Ukrainian words", () => {
    for (const value of Object.values(accountWords.uk)) {
      expect(value).not.toMatch(/[ыэъё]/i);
    }
  });
});
