import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { type Auth, createAuth } from "../src/auth/config.js";
import { createApp, isCronAuthorized, messageOf, statusOf, themeOf } from "../src/app.js";
import { HiveError } from "../src/core/errors.js";
import type { WebVariables } from "../src/web/contract.js";
import { appWords } from "../src/web/i18n/app.js";
import { type TestDb, testDb } from "./helpers/db.js";

const APP_URL = "http://localhost:8787";
const CRON_SECRET = "cron-secret-that-is-long-enough-0123456789";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };
const ERROR_CODES = ["not_found", "invalid", "conflict", "forbidden", "paused"] as const;

describe("statusOf", () => {
  it.each([
    ["not_found", 404],
    ["invalid", 400],
    ["conflict", 409],
    ["paused", 409],
    ["forbidden", 403],
  ] as const)("maps %s to %i", (code, status) => {
    expect(statusOf(code)).toBe(status);
  });
});

describe("messageOf", () => {
  it("gives each code its words", () => {
    expect(messageOf("not_found")).toBe("notFound");
    expect(messageOf("invalid")).toBe("invalid");
    expect(messageOf("conflict")).toBe("conflict");
    expect(messageOf("paused")).toBe("paused");
    expect(messageOf("forbidden")).toBe("forbidden");
  });
});

describe("themeOf", () => {
  it("keeps a known theme and falls back to automatic", () => {
    expect(themeOf("dark")).toBe("dark");
    expect(themeOf("light")).toBe("light");
    expect(themeOf("auto")).toBe("auto");
    expect(themeOf("sepia")).toBe("auto");
    expect(themeOf(undefined)).toBe("auto");
  });
});

describe("isCronAuthorized", () => {
  it("accepts only the bearer token with the secret", () => {
    expect(isCronAuthorized(`Bearer ${CRON_SECRET}`, CRON_SECRET)).toBe(true);
    expect(isCronAuthorized(`Bearer ${CRON_SECRET}x`, CRON_SECRET)).toBe(false);
    expect(isCronAuthorized(CRON_SECRET, CRON_SECRET)).toBe(false);
    expect(isCronAuthorized("Bearer wrong", CRON_SECRET)).toBe(false);
    expect(isCronAuthorized(undefined, CRON_SECRET)).toBe(false);
  });
});

describe("app", () => {
  let db: TestDb;
  let pool: pg.Pool;
  let auth: Auth;
  let app: Hono<{ Variables: WebVariables }>;
  let visitors = 0;

  beforeAll(async () => {
    db = await testDb("app");
    const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
    pool = new pg.Pool({ connectionString: DATABASE_URL, options: "-c search_path=test_app" });
    auth = createAuth(pool, env);
    app = createApp({ db, auth, cronSecret: CRON_SECRET });
    // Added after the app: these routes fail on purpose, so each code of the error page is tested.
    app.get("/fail/:code", (c) => {
      const code = z.enum(ERROR_CODES).parse(c.req.param("code"));
      throw new HiveError(code, "Test failure");
    });
  });

  afterAll(async () => {
    await pool.end();
    await db.close();
  });

  async function signedInCookie(): Promise<string> {
    const email = "ada@example.com";
    const password = "ada-password-1";
    await auth.api.createUser({ body: { email, password, name: "Ada" } });
    visitors += 1;
    const response = await app.request(`${APP_URL}/login`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: APP_URL,
        "x-forwarded-for": `203.0.113.${String(visitors)}`,
      },
      body: new URLSearchParams({ email, password }).toString(),
    });
    expect(response.status).toBe(303);
    return response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0] ?? "")
      .join("; ");
  }

  it("sends the root to the project list", async () => {
    const response = await app.request(`${APP_URL}/`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/projects");
  });

  it("redirects an anonymous visitor to the sign-in page", async () => {
    const response = await app.request(`${APP_URL}/projects`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("lets a signed-in user open the project list", async () => {
    const cookie = await signedInCookie();
    const response = await app.request(`${APP_URL}/projects`, { headers: { cookie } });
    expect(response.status).toBe(200);
  });

  it("answers the Better Auth session call without a session", async () => {
    const response = await app.request(`${APP_URL}/api/auth/get-session`);
    expect(response.status).toBe(200);
  });

  it("refuses /mcp without a token", async () => {
    const response = await app.request(`${APP_URL}/mcp`, { method: "POST" });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).not.toBeNull();
  });

  it("refuses the cron call without the secret", async () => {
    expect((await app.request(`${APP_URL}/api/cron/keepalive`)).status).toBe(401);
    const wrong = { authorization: "Bearer wrong" };
    expect((await app.request(`${APP_URL}/api/cron/keepalive`, { headers: wrong })).status).toBe(401);
  });

  it("runs the keepalive query with the secret", async () => {
    const headers = { authorization: `Bearer ${CRON_SECRET}` };
    const response = await app.request(`${APP_URL}/api/cron/keepalive`, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it.each(ERROR_CODES)("shows the page of %s with its status", async (code) => {
    const response = await app.request(`${APP_URL}/fail/${code}`);
    expect(response.status).toBe(statusOf(code));
    expect(await response.text()).toContain(appWords.en[messageOf(code)]);
  });

  it("keeps the status of a refused form, such as a foreign origin", async () => {
    const response = await app.request(`${APP_URL}/login`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://example.org",
        "x-forwarded-for": "203.0.113.200",
      },
      body: new URLSearchParams({ email: "x@example.com", password: "x" }).toString(),
    });
    expect(response.status).toBe(403);
  });

  it.each(["/login", "/projects", "/fail/forbidden", "/no/such/page", "/api/cron/keepalive", "/mcp"])(
    "sends the security headers with the answer of %s",
    async (path) => {
      const response = await app.request(`${APP_URL}${path}`, { method: "POST" });
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("referrer-policy")).toBe("same-origin");
    },
  );

  it("tells the browser to keep no page, so a new password is not shown from a cache", async () => {
    const response = await app.request(`${APP_URL}/login`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("shows the not-found page for an unknown path", async () => {
    const response = await app.request(`${APP_URL}/no/such/page`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain(appWords.en.notFound);
  });
});
