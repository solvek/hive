import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { bootstrapAdmin } from "../scripts/bootstrap.js";
import { getActor } from "../src/auth/actor.js";
import { type Auth, createAuth } from "../src/auth/config.js";
import { type TestDb, testDb } from "./helpers/db.js";

const APP_URL = "http://localhost:8787";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };

let db: TestDb;
let pool: pg.Pool;
let auth: Auth;
let adminPassword: string;

beforeAll(async () => {
  db = await testDb("auth");
  const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  pool = new pg.Pool({ connectionString: DATABASE_URL, options: "-c search_path=test_auth" });
  auth = createAuth(pool, env);
  adminPassword = (await bootstrapAdmin(auth, pool, "Admin@Example.com")) ?? "";
});

afterAll(async () => {
  await pool.end();
  await db.close();
});

/** Signs in and returns the headers a browser would send next. */
async function signIn(email: string, password: string): Promise<Headers> {
  const { headers } = await auth.api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  });
  const cookie = headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return new Headers({ cookie, origin: APP_URL });
}

async function count(sql: string): Promise<number> {
  const rows = await db.query<{ n: number }>(sql);
  return rows[0]?.n ?? -1;
}

function post(path: string, body: object, headers = new Headers()): Promise<Response> {
  headers.set("content-type", "application/json");
  headers.set("origin", APP_URL);
  return auth.handler(
    new Request(`${APP_URL}/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
  );
}

describe("auth", () => {
  it("rejects public sign-up", async () => {
    const before = await count(`select count(*) as n from "user"`);
    const response = await post("/sign-up/email", {
      email: "stranger@example.com",
      password: "long-enough-password",
      name: "Stranger",
    });
    expect(response.status).toBe(400);
    expect(await count(`select count(*) as n from "user"`)).toBe(before);
  });

  it("lets the admin create a user who can sign in", async () => {
    const admin = await signIn("admin@example.com", adminPassword);
    await auth.api.createUser({
      body: { email: "kim@example.com", password: "kim-password-1", name: "Kim" },
      headers: admin,
    });
    const actor = await getActor(auth, await signIn("kim@example.com", "kim-password-1"));
    expect(actor).toMatchObject({ email: "kim@example.com", isAdmin: false });
    expect(await getActor(auth, admin)).toMatchObject({ isAdmin: true });
  });

  it("gives no actor without a session", async () => {
    expect(await getActor(auth, new Headers())).toBeNull();
  });

  it("forbids admin endpoints to a normal user", async () => {
    await auth.api.createUser({
      body: { email: "lee@example.com", password: "lee-password-1", name: "Lee" },
    });
    const headers = await signIn("lee@example.com", "lee-password-1");
    await expect(auth.api.listUsers({ query: {}, headers })).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
    await expect(
      auth.api.createUser({
        body: { email: "eve@example.com", password: "eve-password-1", name: "Eve" },
        headers,
      }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
  });

  it("makes one admin when bootstrap runs twice", async () => {
    expect(await bootstrapAdmin(auth, pool, "other@example.com")).toBeNull();
    expect(await count(`select count(*) as n from "user" where role = 'admin'`)).toBe(1);
  });

  it("serves no session JWT", async () => {
    const headers = await signIn("admin@example.com", adminPassword);
    const response = await auth.handler(new Request(`${APP_URL}/api/auth/token`, { headers }));
    expect(response.status).toBe(404);
  });

  it("deletes the projects of a deleted user", async () => {
    const admin = await signIn("admin@example.com", adminPassword);
    const { user } = await auth.api.createUser({
      body: { email: "sam@example.com", password: "sam-password-1", name: "Sam" },
      headers: admin,
    });
    await db.query("insert into projects (owner_id, key, name) values ($1, 'sam', 'Sam')", [user.id]);
    await auth.api.removeUser({ body: { userId: user.id }, headers: admin });
    expect(await count("select count(*) as n from projects")).toBe(0);
  });

  it("limits repeated sign-in attempts in the database", async () => {
    let status = 0;
    for (let attempt = 0; attempt < 5 && status !== 429; attempt += 1) {
      const headers = new Headers({ "x-forwarded-for": "203.0.113.7" });
      const body = { email: "kim@example.com", password: "wrong-password" };
      status = (await post("/sign-in/email", body, headers)).status;
    }
    expect(status).toBe(429);
    expect(await count(`select count(*) as n from "rateLimit"`)).toBeGreaterThan(0);
  });
});
