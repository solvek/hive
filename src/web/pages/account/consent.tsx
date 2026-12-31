/** The page where a signed-in user lets an MCP client act for them. Part of accountRoutes. */
import { APIError } from "better-auth/api";
import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import { z } from "zod";
import type { Auth } from "../../../auth/config.js";
import { signedOAuthQuery } from "../../../auth/mcp.js";
import { Layout } from "../../components/layout.js";
import type { View, WebVariables } from "../../contract.js";
import { consentWords } from "../../i18n/consent.js";

const CONSENT_PATH = "/consent";
const LOGIN_PATH = "/login";

const ConsentForm = z.object({ oauth_query: z.string(), answer: z.enum(["allow", "deny"]) });
const ClientRequest = z.object({ client_id: z.string(), redirect_uri: z.url() });

interface ConsentPageProps {
  view: View;
  email: string;
  oauthQuery: string;
  client: { id: string; name: string | undefined; target: string };
}

function ConsentPage({ view, email, oauthQuery, client }: ConsentPageProps) {
  const words = consentWords[view.lang];
  return (
    <Layout view={view} title={words.title}>
      <p>{words.asks}</p>
      <dl>
        <dt>{words.name}</dt>
        <dd>{client.name ?? words.unnamed}</dd>
        <dt>{words.id}</dt>
        <dd>{client.id}</dd>
        <dt>{words.target}</dt>
        <dd>{client.target}</dd>
        <dt>{words.account}</dt>
        <dd>{email}</dd>
      </dl>
      <p>{words.access}</p>
      <p>{words.unverified}</p>
      <form method="post" action={CONSENT_PATH}>
        <input type="hidden" name="oauth_query" value={oauthQuery} />
        <button type="submit" name="answer" value="allow">
          {words.allow}
        </button>{" "}
        <button type="submit" name="answer" value="deny">
          {words.deny}
        </button>
      </form>
    </Layout>
  );
}

function InvalidPage({ view }: { view: View }) {
  const words = consentWords[view.lang];
  return (
    <Layout view={view} title={words.title}>
      <p class="error" role="alert">
        {words.invalid}
      </p>
    </Layout>
  );
}

/** `https://host` of a web address, `scheme://host` of an application's own scheme. */
function targetOf(redirectUri: string): string {
  const { protocol, host } = new URL(redirectUri);
  return host === "" ? protocol : `${protocol}//${host}`;
}

/** What Better Auth throws for a bad request; its own failures are not hidden. */
function isRejection(error: unknown): boolean {
  return error instanceof APIError && error.statusCode < 500;
}

export function consentRoutes(auth: Auth) {
  const sameOrigin = csrf({ origin: new URL(auth.options.baseURL).origin });
  const invalid = (c: Context<{ Variables: WebVariables }>) =>
    c.html(<InvalidPage view={c.get("view")} />, 400);

  return new Hono<{ Variables: WebVariables }>()
    .get(CONSENT_PATH, async (c) => {
      // Another site must not show the page in a frame and trick the user into a click.
      c.header("content-security-policy", "frame-ancestors 'none'");
      c.header("x-frame-options", "DENY");
      const view = c.get("view");
      const oauthQuery = signedOAuthQuery(c.req.url);
      const asked = ClientRequest.safeParse(c.req.query());
      if (oauthQuery === undefined || !asked.success) return invalid(c);
      if (view.actor === undefined) return c.redirect(`${LOGIN_PATH}?${oauthQuery}`, 303);
      const { client_id: id, redirect_uri: redirectUri } = asked.data;
      try {
        const query = { client_id: id };
        const found = await auth.api.getOAuthClientPublic({ query, headers: c.req.raw.headers });
        const client = { id, name: found.client_name, target: targetOf(redirectUri) };
        return await c.html(
          <ConsentPage view={view} email={view.actor.email} oauthQuery={oauthQuery} client={client} />,
        );
      } catch (error) {
        if (isRejection(error)) return invalid(c);
        throw error;
      }
    })
    .post(CONSENT_PATH, sameOrigin, async (c) => {
      const form = ConsentForm.safeParse(await c.req.parseBody());
      if (!form.success) return invalid(c);
      const { oauth_query, answer } = form.data;
      if (c.get("view").actor === undefined) {
        return c.redirect(`${LOGIN_PATH}?${new URLSearchParams(oauth_query).toString()}`, 303);
      }
      try {
        // Better Auth checks the signature and names the next address: the client's, with a code or an error.
        const body = { accept: answer === "allow", oauth_query };
        const headers = new Headers({ cookie: c.req.header("cookie") ?? "" });
        const { url } = await auth.api.oauth2Consent({ body, headers });
        return c.redirect(url, 303);
      } catch (error) {
        if (isRejection(error)) return invalid(c);
        throw error;
      }
    });
}
