# Auth calls

`const auth = createAuth(pool, process.env)` (`src/auth/config.ts`); the actor of a request is `getActor(auth, headers)`.
In a page, `headers` is `c.req.raw.headers`. Copy the `set-cookie` headers of an answer to your response:
`for (const cookie of headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });`

```ts
import { APIError } from "better-auth/api";
import type { Auth } from "../../src/auth/config.js";

// Sign in goes through the handler: auth.api calls skip the rate limit.
// Status 200: signed in; 401: wrong e-mail or password; 429: too many attempts.
export function signIn(auth: Auth, incoming: Headers, email: string, password: string) {
  const url = new URL("/api/auth/sign-in/email", auth.options.baseURL);
  const headers = new Headers({ "content-type": "application/json", origin: url.origin });
  const ip = incoming.get("x-forwarded-for");
  if (ip !== null) headers.set("x-forwarded-for", ip);
  const body = JSON.stringify({ email, password });
  return auth.handler(new Request(url, { method: "POST", headers, body }));
}

export async function signOut(auth: Auth, headers: Headers): Promise<Headers> {
  return (await auth.api.signOut({ headers, returnHeaders: true })).headers;
}

// Ends the other sessions and returns a new cookie. Null: rejected (wrong or too short password).
export async function changePassword(
  auth: Auth,
  headers: Headers,
  currentPassword: string,
  newPassword: string,
): Promise<Headers | null> {
  try {
    const body = { currentPassword, newPassword, revokeOtherSessions: true };
    return (await auth.api.changePassword({ body, headers, returnHeaders: true })).headers;
  } catch (error) {
    if (error instanceof APIError) return null;
    throw error;
  }
}

// Admin calls take the admin's request headers and throw APIError (FORBIDDEN) for anyone else.
export async function createUser(auth: Auth, headers: Headers, email: string, password: string) {
  const body = { email, password, name: email };
  return (await auth.api.createUser({ body, headers })).user; // APIError if the e-mail is taken
}

export async function listUsers(auth: Auth, headers: Headers) {
  const query = { limit: 1000, sortBy: "email" };
  return (await auth.api.listUsers({ query, headers })).users;
}

export async function removeUser(auth: Auth, headers: Headers, userId: string): Promise<void> {
  await auth.api.removeUser({ body: { userId }, headers });
}

// Also ends the user's sessions.
export async function setPassword(
  auth: Auth,
  headers: Headers,
  userId: string,
  newPassword: string,
): Promise<void> {
  await auth.api.setUserPassword({ body: { userId, newPassword }, headers });
}
```

A new password, changed or set by an admin, ends the user's MCP access: a hook in `src/auth/mcp.ts` does it.

## MCP
- `mcpEndpoint(auth, db)` (`src/auth/mcp.ts`) is the handler of `/mcp`, all methods: `(Request) => Promise<Response>`.
- Better Auth has to receive `/api/auth/*` and `/.well-known/*` (discovery): `auth.handler(c.req.raw)`.
- `accountRoutes(auth)` includes the consent page `/consent`. No CSP `form-action`: the sign-in and
  consent forms redirect to the client, on another origin.
