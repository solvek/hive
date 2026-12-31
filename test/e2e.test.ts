import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { bootstrapAdmin } from "../scripts/bootstrap.js";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/auth/config.js";
import type { WebVariables } from "../src/web/contract.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { callTool, type Handler } from "./helpers/mcp.js";
import { cells } from "./helpers/html.js";

const APP_URL = "http://localhost:8787";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };
const CRON_SECRET = "cron-secret-that-is-long-enough-0123456789";
const CALLBACK = "http://127.0.0.1:9999/callback";

const Client = z.object({ client_id: z.string() });
const Tokens = z.object({ access_token: z.string() });

let db: TestDb;
let pool: pg.Pool;
let app: Hono<{ Variables: WebVariables }>;
let adminPassword = "";
let requests = 0;

beforeAll(async () => {
  db = await testDb("e2e");
  const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  pool = new pg.Pool({ connectionString: DATABASE_URL, options: "-c search_path=test_e2e" });
  const auth = createAuth(pool, env);
  app = createApp({ db, auth, cronSecret: CRON_SECRET });
  // The one step that is not HTTP: the first admin comes from scripts/bootstrap.ts.
  adminPassword = (await bootstrapAdmin(auth, pool, "root@example.com")) ?? "";
});

afterAll(async () => {
  await pool.end();
  await db.close();
});

/** Each request is a new address, so the sign-in rate limit stays out. */
async function send(url: string, init: { headers?: Record<string, string>; body?: string } = {}) {
  requests += 1;
  const headers = { "x-forwarded-for": `192.0.2.${String(requests % 250)}`, ...init.headers };
  const body = init.body === undefined ? {} : { method: "POST", body: init.body };
  return app.request(new URL(url, APP_URL).href, { headers, ...body });
}

/** A form POST as a browser sends it. */
function post(path: string, form: Record<string, string>, cookie = "") {
  return send(path, {
    headers: { "content-type": "application/x-www-form-urlencoded", origin: APP_URL, cookie },
    body: new URLSearchParams(form).toString(),
  });
}

async function get(path: string, cookie: string): Promise<string> {
  const response = await send(path, { headers: { cookie } });
  expect(response.status, path).toBe(200);
  return response.text();
}

function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .join("; ");
}

function locationOf(response: Response): URL {
  return new URL(response.headers.get("location") ?? "", APP_URL);
}

async function hiddenQuery(response: Response): Promise<string> {
  const value = /name="oauth_query" value="([^"]*)"/.exec(await response.text())?.[1] ?? "";
  return value.replaceAll("&amp;", "&");
}

async function signIn(email: string, password: string): Promise<string> {
  const response = await post("/login", { email, password });
  expect(response.status).toBe(303);
  return cookieOf(response);
}

/** What an MCP client does from the 401 to the access token, with the user at the site's pages. */
async function mcpToken(email: string, password: string): Promise<string> {
  const refused = await send("/mcp", { headers: { "content-type": "application/json" }, body: "{}" });
  expect(refused.status).toBe(401);
  const registered = await send("/api/auth/oauth2/register", {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Scan agent",
      redirect_uris: [CALLBACK],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
    }),
  });
  const { client_id } = Client.parse(await registered.json());
  const code_verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: CALLBACK,
    state: "state-1",
    code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${APP_URL}/mcp`,
  });
  const start = locationOf(await send(`/api/auth/oauth2/authorize?${query.toString()}`));
  const signInQuery = await hiddenQuery(await send(start.href));
  const signedIn = await post("/login", { email, password, oauth_query: signInQuery });
  const cookie = cookieOf(signedIn);
  const consent = await send(locationOf(signedIn).href, { headers: { cookie } });
  const oauth_query = await hiddenQuery(consent);
  const allowed = await post("/consent", { oauth_query, answer: "allow" }, cookie);
  const answer = await post("/api/auth/oauth2/token", {
    grant_type: "authorization_code",
    client_id,
    redirect_uri: CALLBACK,
    code: locationOf(allowed).searchParams.get("code") ?? "",
    code_verifier,
    resource: `${APP_URL}/mcp`,
  });
  expect(answer.status).toBe(200);
  return Tokens.parse(await answer.json()).access_token;
}

describe("from a new user to the progress on the site", () => {
  it("goes through the whole work of an agent", async () => {
    // The admin adds a user and reads the generated password off the page.
    const admin = await signIn("root@example.com", adminPassword);
    const added = await post("/admin/users", { email: "ann@example.com" }, admin);
    expect(added.status).toBe(200);
    const password = /<code>([^<]+)<\/code>/.exec(await added.text())?.[1] ?? "";
    expect(password).not.toBe("");

    const token = await mcpToken("ann@example.com", password);
    const agent: Handler = (request) => {
      request.headers.set("authorization", `Bearer ${token}`);
      return Promise.resolve(app.request(new Request(`${APP_URL}/mcp`, request)));
    };
    const call = async (name: string, args: Record<string, unknown>) => {
      const answer = await callTool(agent, name, args);
      expect(answer.isError, answer.text).toBe(false);
      return answer.text;
    };

    await call("define", {
      project: "scan",
      name: "Parish books",
      statuses: ["new", "read", "done"],
      chapters: [{ key: "f1", name: "Fond one", pages: 20 }],
    });
    await call("set", { ref: "scan", attrs: { source: "https://example.org/books" } });

    const claimed = await call("claim", { ref: "scan-f1", size: 8, session: { name: "night run" } });
    expect(claimed).toMatch(/^scan-f1-1-8#\d+ new 60 min left$/);
    const batch = claimed.split(" ")[0] ?? "";
    expect(await call("keep", { batches: [batch] })).toBe("ok");

    const user = await signIn("ann@example.com", password);
    const working = await get("/projects/scan/f1/3", user);
    expect(working).toContain("night run");
    expect(working).toContain("test-harness");
    expect(cells(await get("/projects/scan", user))).toContain("In work | 8 | 40%");
    const work = await get("/batches", user);
    expect(work).toContain("night run");
    expect(work).toContain('href="/projects/scan/f1#p1"');

    const released = await call("release", {
      batch,
      updates: [
        { range: "1-5", status: "done", attrs: { lang: "uk" } },
        { range: "6-8", status: "read" },
      ],
    });
    expect(released).toBe("ok");
    const ended = await get("/batches", user);
    expect(ended).toContain("night run");
    expect(ended).toContain("Completed");

    const list = await get("/projects", user);
    expect(list).toContain("Parish books");
    expect(cells(list)).toContain("done | 5 | 25%");
    const project = await get("/projects/scan", user);
    expect(project).toContain("Fond one");
    expect(project).toContain('href="https://example.org/books"');
    expect(cells(project)).toContain("read | 3 | 15%");
    expect(cells(await get("/projects/scan/f1", user))).toContain("new | 12 | 60%");
    const page = await get("/projects/scan/f1/3", user);
    expect(page).toContain("<td>done</td>");
    expect(page).toContain("lang");
    expect(page).not.toContain("night run");

    // The admin sees the same project from the user list.
    const users = await get("/admin", admin);
    const owner = /href="(\/projects\?owner=[^"]+)">1</.exec(users)?.[1] ?? "";
    expect(await get(owner, admin)).toContain("Parish books");
    expect(await get("/projects/scan", admin)).toContain("Fond one");
  });
});
