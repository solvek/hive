import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { getCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getActor } from "./auth/actor.js";
import type { Auth } from "./auth/config.js";
import {
  authBodyLimit,
  isPublicAuthPath,
  keepStrangerOnSite,
  limitRegistration,
  mcpBodyLimit,
} from "./auth/http.js";
import { mcpEndpoint } from "./auth/mcp.js";
import { type ErrorCode, HiveError } from "./core/errors.js";
import type { Db } from "./db/contract.js";
import { cleanup } from "./services/cleanup.js";
import { NAV_PATHS } from "./web/components/layout.js";
import type { Theme, View, WebVariables } from "./web/contract.js";
import type { ErrorMessage } from "./web/i18n/app.js";
import { pickLang } from "./web/i18n/lang.js";
import { accountRoutes } from "./web/pages/account/routes.js";
import { ErrorPage } from "./web/pages/error.js";
import { adminRoutes } from "./web/pages/admin/routes.js";
import { projectListRoutes } from "./web/pages/projects/list.js";
import { batchRoutes } from "./web/pages/batches/list.js";
import { projectRoutes } from "./web/pages/projects/project.js";
import { chapterRoutes } from "./web/pages/projects/chapter.js";
import { pageRoutes } from "./web/pages/projects/page.js";

export interface AppOptions {
  db: Db;
  auth: Auth;
  /** The secret of the daily cron call; the request must send it as a bearer token. */
  cronSecret: string;
}

type Status = 400 | 403 | 404 | 409;

/** The HTTP status of each expected failure. */
export function statusOf(code: ErrorCode): Status {
  switch (code) {
    case "invalid":
      return 400;
    case "forbidden":
      return 403;
    case "not_found":
      return 404;
    case "conflict":
    case "paused":
      return 409;
  }
}

/** The words that explain a failure to the visitor; the codes of the services are not shown. */
export function messageOf(code: ErrorCode): ErrorMessage {
  return code === "not_found" ? "notFound" : code;
}

const ThemeCookie = z.enum(["light", "dark", "auto"]);

/** The theme cookie when it holds a known theme; automatic otherwise. */
export function themeOf(cookie: string | undefined): Theme {
  const parsed = ThemeCookie.safeParse(cookie);
  return parsed.success ? parsed.data : "auto";
}

/** True when the header is `Bearer <secret>`. Compares digests, so the length of the secret does not leak. */
export function isCronAuthorized(header: string | undefined, secret: string): boolean {
  if (header === undefined) return false;
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

/** The whole site: the MCP endpoint, Better Auth and the pages, with the cron route. */
export function createApp({ db, auth, cronSecret }: AppOptions): Hono<{ Variables: WebVariables }> {
  const app = new Hono<{ Variables: WebVariables }>();

  // First, so that every answer has the headers: pages, errors, /mcp and Better Auth alike.
  app.use(
    "*",
    secureHeaders({
      xFrameOptions: "DENY",
      contentSecurityPolicy: { frameAncestors: ["'none'"] },
      xContentTypeOptions: true,
      referrerPolicy: "same-origin",
    }),
  );
  // The pages show what is current (the admin page shows new passwords), so no cache keeps them.
  // Static files come from public/ before this app (the CDN on Vercel), so their caching is unchanged.
  app.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  // Before the view middleware: these need no session, and /mcp must never pass without its token check.
  app.all("/mcp", mcpBodyLimit, (c) => mcpEndpoint(auth, db)(c.req.raw));
  app.post("/api/auth/oauth2/register", authBodyLimit, limitRegistration);
  app.use("/api/auth/oauth2/authorize", keepStrangerOnSite(auth));
  app.all("/api/auth/*", authBodyLimit, (c) =>
    isPublicAuthPath(c.req.path) ? auth.handler(c.req.raw) : c.text("Not Found", 404),
  );
  app.all("/.well-known/*", (c) => auth.handler(c.req.raw));
  app.get("/api/cron/keepalive", async (c) => {
    if (!isCronAuthorized(c.req.header("authorization"), cronSecret)) {
      return c.text("Unauthorized", 401);
    }
    // The queries also keep the free database from pausing.
    await cleanup(db);
    return c.json({ ok: true });
  });

  app.use(async (c, next) => {
    const actor = await getActor(auth, c.req.raw.headers);
    const view: View = {
      lang: pickLang(getCookie(c, "lang"), c.req.header("accept-language")),
      theme: themeOf(getCookie(c, "theme")),
    };
    c.set("db", db);
    c.set("view", actor === null ? view : { ...view, actor });
    await next();
  });

  app.get("/", (c) => c.redirect(NAV_PATHS.home, 303));

  app
    .route("/", accountRoutes(auth))
    .route("/", adminRoutes(auth))
    .route("/", projectListRoutes())
    .route("/", batchRoutes())
    .route("/", projectRoutes(auth))
    .route("/", chapterRoutes(auth))
    .route("/", pageRoutes());

  app.onError((error, c) => {
    // Refused requests, such as a form from another origin, keep the status that the middleware chose.
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof HiveError) {
      return c.html(ErrorPage({ view: c.get("view"), message: messageOf(error.code) }), statusOf(error.code));
    }
    console.error(error);
    return c.text("Internal Server Error", 500);
  });

  app.notFound((c) => c.html(ErrorPage({ view: c.get("view"), message: "notFound" }), 404));

  return app;
}
