/** Authorization of the MCP endpoint: who may call it, and when an access given to a client ends. */
import { requireMcpAuth } from "@better-auth/mcp";
import { createAuthMiddleware, isAPIError } from "better-auth/api";
import { z } from "zod";
import type { Db } from "../db/contract.js";
import type { ToolContext } from "../mcp/contract.js";
import { mcpHandler } from "../mcp/server.js";
import type { Auth } from "./config.js";

const PASSWORD_PATHS: readonly (string | undefined)[] = [
  "/change-password",
  "/admin/set-user-password",
];

const Claims = z.object({ sub: z.string(), azp: z.string(), iat: z.number() });
const Changed = z.object({ user: z.object({ id: z.string() }) });
const Reset = z.object({ userId: z.string() });

/** The MCP resource identifier: the audience of the access tokens. */
export function mcpResource(appUrl: string): string {
  return `${appUrl}/mcp`;
}

/**
 * Runs after every Better Auth call. A new password ends the access of all MCP clients of the user,
 * whichever way it was set; a password set by an admin also ends the user's sessions.
 */
export const endAccessOnNewPassword = createAuthMiddleware(async (ctx) => {
  if (!PASSWORD_PATHS.includes(ctx.path) || isAPIError(ctx.context.returned)) return;
  let userId: string;
  if (ctx.path === "/change-password") {
    userId = Changed.parse(ctx.context.returned).user.id;
  } else {
    userId = Reset.parse(ctx.body).userId;
    // First, so that no old session can grant access again.
    await ctx.context.internalAdapter.deleteUserSessions(userId);
  }
  const where = [{ field: "userId", value: userId }];
  // The consent goes first: without it no access token is accepted.
  for (const model of ["oauthConsent", "oauthAccessToken", "oauthRefreshToken"]) {
    await ctx.context.adapter.deleteMany({ model, where });
  }
});

/**
 * Access tokens are signed and stay valid until they expire, so every call looks up the user and
 * the consent. A token older than the consent belongs to an access that was ended before.
 */
async function findContext(db: Db, claims: z.infer<typeof Claims>): Promise<ToolContext | null> {
  const [row] = await db.query<{ role: string | null; client: string | null }>(
    `select u.role, c.name as client
     from "user" u
     join "oauthConsent" g on g."userId" = u.id
     join "oauthClient" c on c."clientId" = g."clientId"
     where u.id = $1 and c."clientId" = $2 and g."createdAt" <= to_timestamp($3)
       and u.banned is not true and c.disabled is not true
     limit 1`,
    [claims.sub, claims.azp, claims.iat],
  );
  if (row === undefined) return null;
  return {
    db,
    actor: { userId: claims.sub, isAdmin: row.role === "admin" },
    client: row.client === null ? {} : { harness: row.client },
  };
}

/** The handler of `/mcp`: 401 with `WWW-Authenticate` without a valid token, else the MCP server. */
export function mcpEndpoint(auth: Auth, db: Db): (request: Request) => Promise<Response> {
  const guard: (request: Request) => Promise<Response> = requireMcpAuth(
    auth,
    async (request, claims) => {
      const parsed = Claims.safeParse(claims);
      const context = parsed.success ? await findContext(db, parsed.data) : null;
      if (context !== null) return mcpHandler(() => Promise.resolve(context))(request);
      // Answer as for any invalid token, so the client asks for authorization again.
      return guard(new Request(request.url, { headers: { authorization: "Bearer revoked" } }));
    },
    { resource: mcpResource(auth.options.baseURL) },
  );
  return guard;
}

/** The signed authorization request that Better Auth puts in the URL of the sign-in and consent pages. */
export function signedOAuthQuery(url: string): string | undefined {
  const { search, searchParams } = new URL(url);
  return searchParams.has("sig") ? search.slice(1) : undefined;
}
