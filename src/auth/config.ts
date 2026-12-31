import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { admin, jwt } from "better-auth/plugins";
import type pg from "pg";
import { z } from "zod";
import { endAccessOnNewPassword, mcpResource } from "./mcp.js";

const AuthEnv = z.object({
  APP_URL: z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, "")),
  BETTER_AUTH_SECRET: z.string().min(32),
});

/** Better Auth for the whole site. `env` is usually process.env; it is validated here. */
export function createAuth(pool: pg.Pool, env: Record<string, string | undefined>) {
  const { APP_URL, BETTER_AUTH_SECRET } = AuthEnv.parse(env);
  return betterAuth({
    database: pool,
    baseURL: APP_URL,
    secret: BETTER_AUTH_SECRET,
    emailAndPassword: { enabled: true, disableSignUp: true },
    // Instances do not share memory.
    rateLimit: { enabled: true, storage: "database" },
    // The session JWT would be signed with the access tokens' key. Over HTTP a password could be
    // changed without ending the other sessions; the site's page calls auth.api, which stays open.
    disabledPaths: ["/token", "/change-password"],
    hooks: { after: endAccessOnNewPassword },
    telemetry: { enabled: false },
    plugins: [
      admin(),
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        loginPage: "/login",
        consentPage: "/consent",
        resource: mcpResource(APP_URL),
        // Clients act for a user in Hive and get no profile data; refresh tokens need this scope.
        scopes: ["offline_access"],
        grantTypes: ["authorization_code", "refresh_token"],
        accessTokenExpiresIn: 15 * 60,
        // For clients without Client ID Metadata Documents; see "MCP authorization" in the architecture.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        // By default every signed-in user could manage clients and resources over HTTP.
        clientPrivileges: () => false,
        resourcePrivileges: () => false,
      }),
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
