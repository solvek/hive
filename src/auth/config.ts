import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { admin, jwt } from "better-auth/plugins";
import type pg from "pg";
import { z } from "zod";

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
    // The session JWT would be signed with the access tokens' key.
    disabledPaths: ["/token"],
    telemetry: { enabled: false },
    plugins: [
      admin(),
      jwt({ disableSettingJwtHeader: true }),
      mcp({ loginPage: "/login", consentPage: "/consent", resource: `${APP_URL}/mcp` }),
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
