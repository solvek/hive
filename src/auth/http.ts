/** What of Better Auth is served over HTTP, and the limits of what a stranger may send. */
import type { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";

/**
 * Only what MCP clients call. The pages use auth.api and auth.handler directly, so everything else,
 * such as the admin plugin, which would go around Hive's own rules, is not found.
 */
const PUBLIC_PATHS: ReadonlySet<string> = new Set(
  ["oauth2/authorize", "oauth2/token", "oauth2/register", "oauth2/revoke", "jwks", "get-session"].map(
    (path) => `/api/auth/${path}`,
  ),
);

export function isPublicAuthPath(path: string): boolean {
  return PUBLIC_PATHS.has(path);
}

export const authBodyLimit = bodyLimit({ maxSize: 32 * 1024 });
export const mcpBodyLimit = bodyLimit({ maxSize: 1024 * 1024 });

const Registration = z.looseObject({
  client_name: z.string().max(100).optional(),
  redirect_uris: z.array(z.string().max(2000)).max(10).optional(),
});

/** Refuses a client registration whose name or redirect URIs are too large to be stored. */
export async function limitRegistration(c: Context, next: Next): Promise<Response | undefined> {
  const body: unknown = await c.req.raw
    .clone()
    .json()
    .catch(() => undefined);
  if (!Registration.safeParse(body).success) {
    const error_description = "client_name: at most 100 characters; redirect_uris: at most 10";
    return c.json({ error: "invalid_client_metadata", error_description }, 400);
  }
  await next();
  return undefined;
}
