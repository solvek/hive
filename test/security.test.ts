import type { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app.js";
import { type Auth, createAuth } from "../src/auth/config.js";
import type { Actor, SessionInfo } from "../src/core/types.js";
import { createDb, createPool } from "../src/db/pool.js";
import { cleanup } from "../src/services/cleanup.js";
import { defineProject } from "../src/services/define.js";
import { claim, expireBatches, keep, release } from "../src/services/work.js";
import type { WebVariables } from "../src/web/contract.js";
import { type TestDb, testDb } from "./helpers/db.js";

const APP_URL = "http://localhost:8787";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };
const session: SessionInfo = { name: "s", harness: "h", version: "1", attrs: {} };

let db: TestDb;
let pool: pg.Pool;
let auth: Auth;
let app: Hono<{ Variables: WebVariables }>;
let owner: Actor;
let visitors = 0;

function databaseUrl(): string {
  return z.object({ DATABASE_URL: z.url() }).parse(process.env).DATABASE_URL;
}

beforeAll(async () => {
  db = await testDb("security");
  pool = new pg.Pool({ connectionString: databaseUrl(), options: "-c search_path=test_security" });
  auth = createAuth(pool, env);
  app = createApp({ db, auth, cronSecret: "cron-secret-that-is-long-enough-0123456789" });
  const made = await auth.api.createUser({
    body: { email: "root@example.com", password: "root-password-1", name: "Root", role: "admin" },
  });
  owner = { userId: made.user.id, isAdmin: false };
  await defineProject(db, owner, {
    project: "wk",
    name: "Work",
    statuses: ["new", "done"],
    chapters: [{ key: "a", pages: 10 }],
  });
});

afterAll(async () => {
  await pool.end();
  await db.close();
});

/** Each call comes from a new address, so that the rate limit does not stop the test. */
function send(path: string, init: { headers?: Record<string, string>; body?: string } = {}) {
  visitors += 1;
  const headers = { "x-forwarded-for": `10.0.${String(visitors)}.1`, origin: APP_URL, ...init.headers };
  const method = init.body === undefined ? "GET" : "POST";
  return Promise.resolve(app.request(`${APP_URL}${path}`, { ...init, method, headers }));
}

function register(body: Record<string, unknown>) {
  return send("/api/auth/oauth2/register", {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Agent",
      redirect_uris: ["http://127.0.0.1:1234/cb"],
      token_endpoint_auth_method: "none",
      ...body,
    }),
  });
}

async function count(table: string): Promise<number> {
  const rows = await db.query<{ n: number }>(`select count(*) as n from "${table}"`);
  return rows[0]?.n ?? -1;
}

describe("open client registration", () => {
  it("takes an ordinary client", async () => {
    expect((await register({})).status).toBe(201);
  });

  it("refuses a large body", async () => {
    expect((await register({ software_version: "x".repeat(40_000) })).status).toBe(413);
  });

  it("refuses a long name, many redirect URIs and a body that is not JSON", async () => {
    const before = await count("oauthClient");
    expect((await register({ client_name: "x".repeat(101) })).status).toBe(400);
    const redirect_uris = Array.from({ length: 11 }, (_, i) => `http://127.0.0.1:1234/${String(i)}`);
    expect((await register({ redirect_uris })).status).toBe(400);
    const broken = await send("/api/auth/oauth2/register", {
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect(broken.status).toBe(400);
    expect(await count("oauthClient")).toBe(before);
  });

  it("refuses a large MCP body", async () => {
    const response = await send("/mcp", {
      headers: { "content-type": "application/json" },
      body: "x".repeat(1_100_000),
    });
    expect(response.status).toBe(413);
  });
});

describe("cleanup", () => {
  it("deletes old unused clients and expired rows, and keeps the rest", async () => {
    await db.query(`delete from "oauthClient"`);
    for (const name of ["old", "fresh", "consented"]) await register({ client_name: name });
    await db.query(`update "oauthClient" set "createdAt" = now() - interval '2 days' where name <> 'fresh'`);
    await db.query(
      `insert into "oauthConsent" (id, "clientId", "userId", scopes, "createdAt", "updatedAt")
       select 'c1', "clientId", $1, '[]', now(), now() from "oauthClient" where name = 'consented'`,
      [owner.userId],
    );
    await db.query(
      `insert into verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt")
       values ('v1', 'i', 'v', now() - interval '1 minute', now(), now()),
              ('v2', 'i', 'v', now() + interval '1 hour', now(), now())`,
    );

    await cleanup(db);

    const names = await db.query<{ name: string }>(`select name from "oauthClient" order by name`);
    expect(names.map((row) => row.name)).toEqual(["consented", "fresh"]);
    const left = await db.query<{ id: string }>("select id from verification where id in ('v1', 'v2')");
    expect(left).toEqual([{ id: "v2" }]);
  });
});

describe("Better Auth over HTTP", () => {
  it("hides the admin endpoints, also from an admin", async () => {
    visitors += 1;
    const signedIn = await send("/login", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: "root@example.com", password: "root-password-1" }).toString(),
    });
    const cookie = signedIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    const headers = { cookie, "content-type": "application/json" };
    const body = JSON.stringify({ userId: owner.userId, role: "user" });
    for (const path of ["set-role", "remove-user", "create-user", "impersonate-user", "ban-user"]) {
      expect((await send(`/api/auth/admin/${path}`, { headers, body })).status, path).toBe(404);
    }
    expect((await send("/api/auth/admin/list-users", { headers })).status).toBe(404);
    expect((await send("/api/auth/oauth2/delete-consent", { headers, body })).status).toBe(404);
  });

  it("keeps what agents need", async () => {
    expect((await send("/api/auth/jwks")).status).toBe(200);
    expect((await send("/.well-known/oauth-authorization-server/api/auth")).status).toBe(200);
  });
});

describe("a batch taken again after it expired", () => {
  it("cannot be kept or released by the agent that lost it", async () => {
    const request = { ref: { project: "wk", chapter: "a" }, session };
    const first = await claim(db, owner, request);
    await db.query("update batches set expires_at = now() - interval '1 minute'");
    const second = await claim(db, owner, request);
    if (first === null || second === null) throw new Error("expected pages");

    expect(second.batch).not.toBe(first.batch);
    expect(await keep(db, owner, [first.batch])).toEqual({ expired: [first.batch] });
    await expect(release(db, owner, first.batch)).rejects.toMatchObject({ code: "not_found" });
    expect(await keep(db, owner, [second.batch])).toEqual({ expired: [] });
    await release(db, owner, second.batch);
  });

  it("does not wait for a batch that another transaction holds", async () => {
    await claim(db, owner, { ref: { project: "wk" }, session });
    await db.query("update batches set expires_at = now() - interval '1 minute'");
    await db.tx(async (tx) => {
      await tx.query("select id from batches for update");
      await expireBatches(db);
    });
    await expireBatches(db);
    expect(await count("batches")).toBe(0);
  });
});

describe("pause against claim", () => {
  it("makes a claim that runs while the project is being paused wait and fail", async () => {
    let claimed: Promise<unknown> = Promise.resolve();
    await db.tx(async (tx) => {
      await tx.query("update projects set paused = true where key = 'wk'");
      claimed = claim(db, owner, { ref: { project: "wk" }, session }).then(
        () => "claimed",
        (error: unknown) => error,
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(await claimed).toMatchObject({ code: "paused" });
    await db.query("update projects set paused = false where key = 'wk'");
  });

  it("leaves a project that is being paused out of a claim that names none", async () => {
    await db.query("delete from batches");
    let claimed: Promise<unknown> = Promise.resolve();
    await db.tx(async (tx) => {
      await tx.query("update projects set paused = true where owner_id = $1", [owner.userId]);
      claimed = claim(db, owner, { session });
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(await claimed).toBeNull();
    await db.query("update projects set paused = false where owner_id = $1", [owner.userId]);
  });
});

describe("database connections", () => {
  const deadlock = () => Object.assign(new Error("deadlock detected"), { code: "40P01" });

  it("runs a deadlocked transaction again, three times at most", async () => {
    let attempts = 0;
    await db.tx(async () => {
      attempts += 1;
      await Promise.resolve();
      if (attempts < 3) throw deadlock();
    });
    expect(attempts).toBe(3);

    attempts = 0;
    await expect(
      db.tx(async () => {
        attempts += 1;
        await Promise.resolve();
        throw deadlock();
      }),
    ).rejects.toMatchObject({ code: "40P01" });
    expect(attempts).toBe(4);
  });

  async function drop(backend: number): Promise<void> {
    await db.query("select pg_terminate_backend($1)", [backend]);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  it("outlives a dropped idle connection", async () => {
    const other = createDb(databaseUrl());
    const rows = await other.query<{ pid: number }>("select pg_backend_pid() as pid");
    await drop(rows[0]?.pid ?? 0);
    expect(await other.query("select 1 as one")).toEqual([{ one: 1 }]);
    await other.close();

    const raw = createPool({ connectionString: databaseUrl() });
    const found = await raw.query<{ pid: number }>("select pg_backend_pid() as pid");
    await drop(found.rows[0]?.pid ?? 0);
    expect((await raw.query("select 1 as one")).rows).toEqual([{ one: 1 }]);
    await raw.end();
  });
});

describe("indexes", () => {
  it("covers the cascades and the reading of project attributes", async () => {
    const rows = await db.query<{ indexname: string }>(
      "select indexname from pg_indexes where schemaname = 'test_security' and tablename = 'attributes'",
    );
    expect(rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining(["attributes_chapter", "attributes_project_own"]),
    );
  });
});

describe("a visitor without a session at the authorization endpoint", () => {
  const callback = "https://untrusted.example/cb";

  async function authorize(extra: Record<string, string>, headers: Record<string, string> = {}) {
    const made = await register({ redirect_uris: [callback] });
    const { client_id } = z.object({ client_id: z.string() }).parse(await made.json());
    const query = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: callback,
      state: "s",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      resource: `${APP_URL}/mcp`,
      ...extra,
    });
    return send(`/api/auth/oauth2/authorize?${query.toString()}`, { headers });
  }

  it("gets an error instead of a redirect to the client for prompt=none", async () => {
    const response = await authorize({ prompt: "none" });
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.json()).toMatchObject({ error: "login_required" });
  });

  it("is not sent to the client by a faulty request either", async () => {
    const response = await authorize({ scope: "nonsense" });
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.json()).toMatchObject({ error: "invalid_scope" });
  });

  it("still goes to the sign-in page", async () => {
    const response = await authorize({});
    expect(response.status).toBe(302);
    expect(new URL(response.headers.get("location") ?? "", APP_URL).pathname).toBe("/login");
  });

  it("does not stop a signed-in user from being sent back to the client", async () => {
    const signedIn = await send("/login", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: "root@example.com", password: "root-password-1" }).toString(),
    });
    const cookie = signedIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    const response = await authorize({ prompt: "none" }, { cookie });
    const location = new URL(response.headers.get("location") ?? "", APP_URL);
    expect(location.origin + location.pathname).toBe(callback);
    expect(location.searchParams.get("error")).toBe("consent_required");
  });
});
