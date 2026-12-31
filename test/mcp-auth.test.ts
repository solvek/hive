import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { getActor } from "../src/auth/actor.js";
import { type Auth, createAuth } from "../src/auth/config.js";
import { mcpEndpoint } from "../src/auth/mcp.js";
import { defineProject } from "../src/services/define.js";
import type { View, WebVariables } from "../src/web/contract.js";
import { accountWords } from "../src/web/i18n/account.js";
import { consentWords } from "../src/web/i18n/consent.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { accountRoutes } from "../src/web/pages/account/routes.js";
import { adminRoutes } from "../src/web/pages/admin/routes.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { callTool, type Era, type Handler } from "./helpers/mcp.js";

const APP_URL = "http://localhost:8787";
const env = { APP_URL, BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789" };
const CALLBACK = "http://127.0.0.1:9999/callback";
const ERAS: Era[] = ["2025-11-25", "2026-07-28"];

const Metadata = z.object({ resource: z.string(), authorization_servers: z.tuple([z.string()]) });
const ServerMetadata = z.object({
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  registration_endpoint: z.string(),
  client_id_metadata_document_supported: z.literal(true),
});
const Client = z.object({ client_id: z.string() });
const Tokens = z.object({ access_token: z.string(), refresh_token: z.string(), expires_in: z.number() });

let db: TestDb;
let pool: pg.Pool;
let auth: Auth;
let app: Hono<{ Variables: WebVariables }>;
let lang: Lang = "en";
let visitors = 0;

beforeAll(async () => {
  db = await testDb("mcp_auth");
  const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  pool = new pg.Pool({ connectionString: DATABASE_URL, options: "-c search_path=test_mcp_auth" });
  auth = createAuth(pool, env);
  const mcp = mcpEndpoint(auth, db);
  app = new Hono<{ Variables: WebVariables }>();
  app.all("/mcp", (c) => mcp(c.req.raw));
  app.all("/api/auth/*", (c) => auth.handler(c.req.raw));
  app.all("/.well-known/*", (c) => auth.handler(c.req.raw));
  app.use(async (c, next) => {
    const actor = await getActor(auth, c.req.raw.headers);
    const view: View = { lang, theme: "auto" };
    c.set("db", db);
    c.set("view", actor === null ? view : { ...view, actor });
    await next();
  });
  app.route("/", accountRoutes(auth));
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
  await defineProject(db, { userId: user.id, isAdmin: false }, {
    project: name,
    name: "Scans",
    statuses: ["new"],
  });
  return { id: user.id, email, password };
}
type Account = Awaited<ReturnType<typeof addAccount>>;

/** Each request is a new address, so the rate limit stays out. */
async function send(url: string, init: { headers?: Record<string, string>; body?: string } = {}) {
  visitors += 1;
  const headers = { "x-forwarded-for": `198.51.100.${String(visitors)}`, ...init.headers };
  const body = init.body === undefined ? {} : { method: "POST", body: init.body };
  return app.request(new URL(url, APP_URL).href, { headers, ...body });
}

/** A form POST as a browser sends it. */
function post(path: string, form: Record<string, string>, cookie = "", origin = APP_URL) {
  return send(path, {
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams(form).toString(),
  });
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

/** The hidden field of the sign-in or consent form. */
async function oauthQueryOf(response: Response): Promise<string> {
  const value = /name="oauth_query" value="([^"]*)"/.exec(await response.text())?.[1] ?? "";
  return value.replaceAll("&amp;", "&");
}

async function register(name = "Test agent"): Promise<string> {
  const response = await send("/api/auth/oauth2/register", {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [CALLBACK],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
    }),
  });
  expect(response.status).toBe(201);
  return Client.parse(await response.json()).client_id;
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

function authorizeUrl(clientId: string, challenge: string): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    state: "state-1",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: `${APP_URL}/mcp`,
  });
  return `/api/auth/oauth2/authorize?${query.toString()}`;
}

function requestToken(form: Record<string, string>) {
  return post("/api/auth/oauth2/token", { resource: `${APP_URL}/mcp`, ...form });
}

/** From the authorization request to the consent page, through the sign-in page. */
async function openConsent(account: Account, clientId: string, challenge: string) {
  const start = await send(authorizeUrl(clientId, challenge));
  expect(locationOf(start).pathname).toBe("/login");
  const oauth_query = await oauthQueryOf(await send(locationOf(start).href));
  const { email, password } = account;
  const signedIn = await post("/login", { email, password, oauth_query });
  expect(signedIn.status).toBe(303);
  expect(locationOf(signedIn).pathname).toBe("/consent");
  return { cookie: cookieOf(signedIn), url: locationOf(signedIn).href };
}

/** The whole flow of a new client; returns what it holds afterwards. */
async function connect(account: Account, clientId?: string) {
  const client = clientId ?? (await register());
  const { verifier, challenge } = pkce();
  const { cookie, url } = await openConsent(account, client, challenge);
  const oauth_query = await oauthQueryOf(await send(url, { headers: { cookie } }));
  const allowed = await post("/consent", { oauth_query, answer: "allow" }, cookie);
  const callback = locationOf(allowed);
  expect(callback.origin + callback.pathname).toBe(CALLBACK);
  expect(callback.searchParams.get("state")).toBe("state-1");
  const code = callback.searchParams.get("code") ?? "";
  const answer = await requestToken({
    grant_type: "authorization_code",
    client_id: client,
    redirect_uri: CALLBACK,
    code,
    code_verifier: verifier,
  });
  expect(answer.status).toBe(200);
  const tokens = Tokens.parse(await answer.json());
  return { client, cookie, ...tokens };
}

function agent(token: string): Handler {
  return (request) => {
    request.headers.set("authorization", `Bearer ${token}`);
    return Promise.resolve(app.request(new Request(`${APP_URL}/mcp`, request)));
  };
}

async function statusOf(token: string): Promise<number> {
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };
  return (await send("/mcp", { headers, body: "{}" })).status;
}

async function expectEnded(access: { client: string; access_token: string; refresh_token: string }) {
  expect(await statusOf(access.access_token)).toBe(401);
  const { client: client_id, refresh_token } = access;
  const refreshed = await requestToken({ grant_type: "refresh_token", client_id, refresh_token });
  expect(refreshed.status).toBe(400);
}

describe("discovery", () => {
  it("answers 401 without a token and leads to the authorization server", async () => {
    const response = await send("/mcp", { headers: { "content-type": "application/json" }, body: "{}" });
    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1] ?? "";
    const resource = Metadata.parse(await (await send(metadataUrl)).json());
    expect(resource.resource).toBe(`${APP_URL}/mcp`);

    const issuer = new URL(resource.authorization_servers[0]);
    const path = `/.well-known/oauth-authorization-server${issuer.pathname}`;
    const server = ServerMetadata.parse(await (await send(path)).json());
    expect(server.token_endpoint).toBe(`${APP_URL}/api/auth/oauth2/token`);
  });

  it("rejects a token that is not signed by Hive", async () => {
    const response = await send("/mcp", { headers: { authorization: "Bearer nonsense" }, body: "{}" });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("invalid_token");
  });
});

describe("authorization", () => {
  it.each(ERAS)("lets a %s client act as the user and reach no other user's project", async (era) => {
    const year = era.slice(2, 4);
    const ann = await addAccount(`ann${year}`);
    await addAccount(`bob${year}`);
    const access = await connect(ann);
    expect(access.expires_in).toBeLessThanOrEqual(900);

    const own = await callTool(agent(access.access_token), "list", {}, era);
    expect(own.text).toContain(`ann${year} `);
    expect(own.text).not.toContain(`bob${year}`);
    const other = await callTool(agent(access.access_token), "list", { ref: `bob${year}` }, era);
    expect(other).toMatchObject({ isError: true });
    expect(other.text).toContain("not_found");
  });

  it("gives a new access token for a refresh token", async () => {
    const access = await connect(await addAccount("cid"));
    const { client: client_id, refresh_token } = access;
    const answer = await requestToken({ grant_type: "refresh_token", client_id, refresh_token });
    const { access_token } = Tokens.parse(await answer.json());
    expect((await callTool(agent(access_token), "list")).text).toContain("cid Scans");
  });

  it("refuses a wrong PKCE verifier and a request without PKCE", async () => {
    const dee = await addAccount("dee");
    const client = await register();
    const { cookie, url } = await openConsent(dee, client, pkce().challenge);
    const oauth_query = await oauthQueryOf(await send(url, { headers: { cookie } }));
    const allowed = await post("/consent", { oauth_query, answer: "allow" }, cookie);
    const answer = await requestToken({
      grant_type: "authorization_code",
      client_id: client,
      redirect_uri: CALLBACK,
      code: locationOf(allowed).searchParams.get("code") ?? "",
      code_verifier: pkce().verifier,
    });
    expect(answer.status).toBe(400);

    const plain = new URL(authorizeUrl(client, ""), APP_URL);
    plain.searchParams.delete("code_challenge");
    plain.searchParams.delete("code_challenge_method");
    const refused = locationOf(await send(plain.href, { headers: { cookie } }));
    expect(refused.searchParams.get("error")).toBe("invalid_request");
  });

  it("lets no user manage OAuth clients", async () => {
    const { cookie } = await connect(await addAccount("eli"));
    const list = await send("/api/auth/oauth2/get-clients", { headers: { cookie } });
    expect(list.status).toBe(401);
    const create = await send("/api/auth/oauth2/create-client", {
      headers: { cookie, origin: APP_URL, "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["https://client.example/callback"] }),
    });
    expect(create.status).toBe(401);
  });
});

describe("sign-in page", () => {
  it("keeps the request after a wrong password", async () => {
    const fay = await addAccount("fay");
    const start = locationOf(await send(authorizeUrl(await register(), pkce().challenge)));
    const oauth_query = start.search.slice(1);
    const failed = await post("/login", { email: fay.email, password: "wrong-password", oauth_query });
    expect(failed.status).toBe(401);
    expect(await oauthQueryOf(failed)).toBe(oauth_query);
  });

  it("refuses a changed request and does not sign in", async () => {
    const gil = await addAccount("gil");
    const start = locationOf(await send(authorizeUrl(await register(), pkce().challenge)));
    start.searchParams.set("redirect_uri", "https://evil.example/");
    const { email, password } = gil;
    const oauth_query = start.search.slice(1);
    const response = await post("/login", { email, password, oauth_query });
    expect(response.status).toBe(400);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(await response.text()).toContain(accountWords.en.requestExpired);
  });
});

describe("consent page", () => {
  it("shows the client in every language, escaped, and cannot be framed", async () => {
    const hal = await addAccount("hal");
    const client = await register("<b>Agent</b>");
    const { cookie, url } = await openConsent(hal, client, pkce().challenge);
    for (const code of LANGS) {
      lang = code;
      const response = await send(url, { headers: { cookie } });
      const html = await response.text();
      expect(response.status).toBe(200);
      expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(html).toContain(consentWords[code].allow);
      expect(html).toContain("&lt;b&gt;Agent&lt;/b&gt;");
      expect(html).toContain("http://127.0.0.1:9999");
      expect(html).toContain(hal.email);
    }
    lang = "en";
  });

  it("tells the client about a denial and gives no code", async () => {
    const ivy = await addAccount("ivy");
    const { cookie, url } = await openConsent(ivy, await register(), pkce().challenge);
    const oauth_query = new URL(url).search.slice(1);
    const { searchParams } = locationOf(await post("/consent", { oauth_query, answer: "deny" }, cookie));
    expect(searchParams.get("error")).toBe("access_denied");
    expect(searchParams.has("code")).toBe(false);
  });

  it("sends a visitor without a session to the sign-in page with the request", async () => {
    const jan = await addAccount("jan");
    const { url } = await openConsent(jan, await register(), pkce().challenge);
    const response = await send(url);
    expect(locationOf(response).pathname).toBe("/login");
    expect(locationOf(response).search).toBe(new URL(url).search);
  });

  it("refuses a foreign origin, a changed request and a page without a request", async () => {
    const kim = await addAccount("kim");
    const { cookie, url } = await openConsent(kim, await register(), pkce().challenge);
    const oauth_query = new URL(url).search.slice(1);
    const form = { oauth_query, answer: "allow" };
    expect((await post("/consent", form, cookie, "https://evil.example")).status).toBe(403);
    const changed = { ...form, oauth_query: `${oauth_query}&scope=more` };
    expect((await post("/consent", changed, cookie)).status).toBe(400);
    expect((await send("/consent", { headers: { cookie } })).status).toBe(400);
    const left = await db.query(`select 1 from "oauthConsent" where "userId" = $1`, [kim.id]);
    expect(left).toEqual([]);
  });

  it("uses no letters that only Russian uses in Ukrainian words", () => {
    for (const value of Object.values(consentWords.uk)) expect(value).not.toMatch(/[ыэъё]/i);
  });
});

describe("the end of an access", () => {
  it("rejects the token of a deleted user", async () => {
    const lee = await addAccount("lee");
    const access = await connect(lee);
    expect(await statusOf(access.access_token)).not.toBe(401);
    await db.query(`delete from "user" where id = $1`, [lee.id]);
    const headers = { authorization: `Bearer ${access.access_token}` };
    const response = await send("/mcp", { headers, body: "{}" });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/resource_metadata.*invalid_token|invalid_token.*resource_metadata/);
    await expectEnded(access);
  });

  it("rejects tokens after the user changes the password, only this user's", async () => {
    const mia = await addAccount("mia");
    const access = await connect(mia);
    const other = await connect(await addAccount("ned"));
    const wrong = { current: "wrong-password", next: "mia-password-2", repeat: "mia-password-2" };
    expect((await post("/password", wrong, access.cookie)).status).toBe(400);
    expect(await statusOf(access.access_token)).not.toBe(401);

    const changed = await post("/password", { ...wrong, current: mia.password }, access.cookie);
    expect(changed.status).toBe(303);
    await expectEnded(access);
    expect(await statusOf(other.access_token)).not.toBe(401);
  });

  it("does not revive an old token when the user connects the client again", async () => {
    const oda = await addAccount("oda");
    const access = await connect(oda);
    await db.query(`delete from "oauthConsent" where "userId" = $1`, [oda.id]);
    const again = await connect(oda, access.client);
    // As if the user came back a minute later: the token's time is in whole seconds.
    await db.query(
      `update "oauthConsent" set "createdAt" = now() + interval '1 minute' where "userId" = $1`,
      [oda.id],
    );
    expect(await statusOf(access.access_token)).toBe(401);
    await db.query(`update "oauthConsent" set "createdAt" = now() - interval '1 minute'`);
    expect(await statusOf(again.access_token)).not.toBe(401);
  });

  it("rejects tokens and sessions after an admin resets the password", async () => {
    const admin = await addAccount("root", "admin");
    const pat = await addAccount("pat");
    const access = await connect(pat);
    const signedIn = await post("/login", { email: admin.email, password: admin.password });
    const reset = await post(`/admin/users/${pat.id}/reset`, {}, cookieOf(signedIn));
    expect(reset.status).toBe(200);
    await expectEnded(access);
    expect(await getActor(auth, new Headers({ cookie: access.cookie }))).toBeNull();
  });

  it("shows the new password to an admin who resets their own", async () => {
    const admin = await addAccount("boss", "admin");
    const signedIn = await post("/login", { email: admin.email, password: admin.password });
    const reset = await post(`/admin/users/${admin.id}/reset`, {}, cookieOf(signedIn));
    expect(reset.status).toBe(200);
    expect(await reset.text()).toMatch(/<code>[^<]{16}<\/code>/);
  });

  it("changes no password over the bare Better Auth endpoint", async () => {
    expect((await post("/api/auth/change-password", {})).status).toBe(404);
  });
});
