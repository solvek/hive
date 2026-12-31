/** Sign in, sign out and change of the own password. The app mounts these routes at "/". */
import { APIError } from "better-auth/api";
import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import { z } from "zod";
import type { Auth } from "../../../auth/config.js";
import { signedOAuthQuery } from "../../../auth/mcp.js";
import { forgetPasswordGuesses, takePasswordGuess } from "../../../services/guesses.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import type { View, WebVariables } from "../../contract.js";
import { accountWords } from "../../i18n/account.js";
import { consentRoutes } from "./consent.js";

const LOGIN_PATH = "/login";

/** `oauth_query` is the signed request of an MCP client that waits for the sign-in. */
const LoginForm = z.object({
  email: z.string(),
  password: z.string(),
  oauth_query: z.string().optional(),
});
const OAuthRedirect = z.object({ redirect: z.literal(true), url: z.string() });
const OAuthError = z.object({ error: z.literal("invalid_signature") });

const Password = z.string().min(8).max(128);
const PasswordForm = z.object({ current: z.string(), next: z.string(), repeat: z.string() });

type LoginError = "wrongCredentials" | "tooManyAttempts" | "requestExpired";
type PasswordError = "wrongPassword" | "badLength" | "mismatch" | "tooManyGuesses";

interface LoginPageProps {
  view: View;
  oauthQuery: string | undefined;
  error?: LoginError;
}

function LoginPage({ view, oauthQuery, error }: LoginPageProps) {
  const words = accountWords[view.lang];
  return (
    <Layout view={view} title={words.signInTitle}>
      {error !== undefined && (
        <p class="error" role="alert">
          {words[error]}
        </p>
      )}
      <form method="post" action={LOGIN_PATH}>
        {oauthQuery !== undefined && <input type="hidden" name="oauth_query" value={oauthQuery} />}
        <p>
          <label>
            {words.email} <input type="email" name="email" autocomplete="username" required />
          </label>
        </p>
        <p>
          <label>
            {words.password}{" "}
            <input type="password" name="password" autocomplete="current-password" required />
          </label>
        </p>
        <button type="submit">{words.signIn}</button>
      </form>
    </Layout>
  );
}

interface PasswordPageProps {
  view: View;
  error?: PasswordError;
  changed?: boolean;
}

function PasswordPage({ view, error, changed = false }: PasswordPageProps) {
  const words = accountWords[view.lang];
  return (
    <Layout view={view} title={words.passwordTitle}>
      {changed && <p role="status">{words.changed}</p>}
      {error !== undefined && (
        <p class="error" role="alert">
          {words[error]}
        </p>
      )}
      <form method="post" action={NAV_PATHS.account}>
        <p>
          <label>
            {words.current}{" "}
            <input type="password" name="current" autocomplete="current-password" required />
          </label>
        </p>
        {(["next", "repeat"] as const).map((name) => (
          <p>
            <label>
              {words[name]}{" "}
              <input
                type="password"
                name={name}
                autocomplete="new-password"
                minlength={8}
                maxlength={128}
                required
              />
            </label>
          </p>
        ))}
        <button type="submit">{words.change}</button>
      </form>
    </Layout>
  );
}

/** Sign in goes through the handler: auth.api calls skip the rate limit. */
function signIn(auth: Auth, incoming: Headers, form: z.infer<typeof LoginForm>) {
  const url = new URL("/api/auth/sign-in/email", auth.options.baseURL);
  const headers = new Headers({ "content-type": "application/json", origin: url.origin });
  const ip = incoming.get("x-forwarded-for");
  if (ip !== null) headers.set("x-forwarded-for", ip);
  return auth.handler(new Request(url, { method: "POST", headers, body: JSON.stringify(form) }));
}

/** Ends the other sessions and returns a new cookie. Null: the current password is wrong. */
async function changePassword(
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

function copyCookies(c: Context, from: Headers): void {
  for (const cookie of from.getSetCookie()) c.header("set-cookie", cookie, { append: true });
}

export function accountRoutes(auth: Auth) {
  // Given to each POST route: mounted at "/", a `use` would also guard /mcp and /api/auth.
  const sameOrigin = csrf({ origin: new URL(auth.options.baseURL).origin });

  return new Hono<{ Variables: WebVariables }>()
    .route("/", consentRoutes(auth))
    .get(LOGIN_PATH, (c) =>
      c.html(<LoginPage view={c.get("view")} oauthQuery={signedOAuthQuery(c.req.url)} />),
    )
    .post(LOGIN_PATH, sameOrigin, async (c) => {
      const view = c.get("view");
      const form = LoginForm.safeParse(await c.req.parseBody());
      const oauthQuery = form.data?.oauth_query;
      const answer = form.success ? await signIn(auth, c.req.raw.headers, form.data) : null;
      if (answer?.status === 429) {
        return c.html(
          <LoginPage view={view} oauthQuery={oauthQuery} error="tooManyAttempts" />,
          429,
        );
      }
      if (answer?.ok !== true) {
        if (answer !== null && answer.status >= 500) {
          throw new Error(`Sign in failed with status ${String(answer.status)}`);
        }
        if (answer?.status === 400 && OAuthError.safeParse(await answer.json()).success) {
          return c.html(<LoginPage view={view} oauthQuery={undefined} error="requestExpired" />, 400);
        }
        return c.html(
          <LoginPage view={view} oauthQuery={oauthQuery} error="wrongCredentials" />,
          401,
        );
      }
      copyCookies(c, answer.headers);
      if (oauthQuery === undefined) return c.redirect(NAV_PATHS.home, 303);
      // Better Auth answers with the next step of the authorization: the consent page or the client.
      return c.redirect(OAuthRedirect.parse(await answer.json()).url, 303);
    })
    .post(NAV_PATHS.signOut, sameOrigin, async (c) => {
      const { headers } = await auth.api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
      copyCookies(c, headers);
      return c.redirect(LOGIN_PATH, 303);
    })
    .get(NAV_PATHS.account, (c) => {
      const view = c.get("view");
      if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);
      return c.html(<PasswordPage view={view} changed={c.req.query("changed") === "1"} />);
    })
    .post(NAV_PATHS.account, sameOrigin, async (c) => {
      const view = c.get("view");
      if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);
      const reject = (error: PasswordError, status: 400 | 429 = 400) =>
        c.html(<PasswordPage view={view} error={error} />, status);

      const form = PasswordForm.safeParse(await c.req.parseBody());
      if (!form.success || !Password.safeParse(form.data.next).success) return reject("badLength");
      const { current, next, repeat } = form.data;
      if (next !== repeat) return reject("mismatch");
      // auth.api skips the rate limit, and a stolen session must not be able to guess the password.
      const db = c.get("db");
      if (!(await takePasswordGuess(db, view.actor.userId))) return reject("tooManyGuesses", 429);
      const headers = await changePassword(auth, c.req.raw.headers, current, next);
      if (headers === null) return reject("wrongPassword");
      await forgetPasswordGuesses(db, view.actor.userId);
      copyCookies(c, headers);
      return c.redirect(`${NAV_PATHS.account}?changed=1`, 303);
    });
}
