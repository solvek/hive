/** User administration for admins: list, add, delete and reset passwords. The app mounts these routes at "/". */
import { APIError } from "better-auth/api";
import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import { z } from "zod";
import type { Auth } from "../../../auth/config.js";
import type { Db } from "../../../db/contract.js";
import { generatePassword } from "../../../core/password.js";
import { listProjects } from "../../../services/read.js";
import { ConfirmButton } from "../../components/confirm-button.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import type { View, WebVariables } from "../../contract.js";
import { usersWords } from "../../i18n/users.js";

const LOGIN_PATH = "/login";

const EmailForm = z.object({ email: z.email() });
const UserId = z.string().min(1).max(255);

type UsersError = "invalidEmail" | "emailTaken" | "adminCannotDelete" | "notFound";

interface UserRow {
  id: string;
  email: string;
  role: string;
  projects: number;
}

interface Notice {
  kind: "created" | "reset";
  email: string;
  password: string;
}

interface UsersPageProps {
  view: View;
  users: UserRow[];
  error?: UsersError;
  notice?: Notice;
}

type Admin = NonNullable<View["actor"]>;

/** Replaces each `{name}` of a word with its value. */
function fill(template: string, values: Record<string, string | number>): string {
  let text = template;
  for (const [name, value] of Object.entries(values)) {
    text = text.replaceAll(`{${name}}`, () => String(value));
  }
  return text;
}

function userPath(id: string, action: "delete" | "reset"): string {
  return `${NAV_PATHS.users}/users/${encodeURIComponent(id)}/${action}`;
}

function ForbiddenPage({ view }: { view: View }) {
  const words = usersWords[view.lang];
  return (
    <Layout view={view} title={words.title}>
      <p class="error" role="alert">
        {words.forbidden}
      </p>
    </Layout>
  );
}

function UsersPage({ view, users, error, notice }: UsersPageProps) {
  const words = usersWords[view.lang];
  return (
    <Layout view={view} title={words.title}>
      {notice !== undefined && (
        <p role="status">
          {fill(notice.kind === "created" ? words.createdNotice : words.resetNotice, {
            email: notice.email,
          })}{" "}
          <code>{notice.password}</code>
        </p>
      )}
      {error !== undefined && (
        <p class="error" role="alert">
          {words[error]}
        </p>
      )}
      <h2>{words.add}</h2>
      <form method="post" action={`${NAV_PATHS.users}/users`}>
        <p>
          <label>
            {words.email} <input type="email" name="email" autocomplete="off" required />
          </label>
        </p>
        <button type="submit">{words.addButton}</button>
      </form>
      <table>
        <thead>
          <tr>
            <th>{words.email}</th>
            <th>{words.role}</th>
            <th>{words.projects}</th>
            <th>{words.actions}</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <tr>
              <td>{user.email}</td>
              <td>{user.role === "admin" ? words.roleAdmin : words.roleUser}</td>
              <td>
                <a href={`${NAV_PATHS.projects}?owner=${encodeURIComponent(user.id)}`}>
                  {user.projects}
                </a>
              </td>
              <td>
                <form method="post" action={userPath(user.id, "reset")}>
                  <button type="submit">{words.reset}</button>
                </form>
                {user.role !== "admin" && (
                  <ConfirmButton
                    view={view}
                    action={userPath(user.id, "delete")}
                    label={words.delete}
                    question={fill(words.deleteQuestion, {
                      email: user.email,
                      count: user.projects,
                    })}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Layout>
  );
}

type Access = { response: Response } | { view: View; admin: Admin };

/** The signed-in admin, or the response that refuses the request. */
async function requireAdmin(c: Context<{ Variables: WebVariables }>): Promise<Access> {
  const view = c.get("view");
  if (view.actor === undefined) return { response: c.redirect(LOGIN_PATH, 303) };
  if (!view.actor.isAdmin) return { response: await c.html(<ForbiddenPage view={view} />, 403) };
  return { view, admin: view.actor };
}

// The admin plugin's calls take the admin's request headers and throw APIError for anyone else.
async function listUsers(auth: Auth, headers: Headers) {
  const query = { limit: 1000, sortBy: "email" };
  return (await auth.api.listUsers({ query, headers })).users;
}

async function loadUsers(auth: Auth, db: Db, admin: Admin, headers: Headers): Promise<UserRow[]> {
  const users = await listUsers(auth, headers);
  return Promise.all(
    users.map(async (user) => ({
      id: user.id,
      email: user.email,
      role: user.role ?? "user",
      projects: (await listProjects(db, admin, { ownerId: user.id })).length,
    })),
  );
}

async function findUser(auth: Auth, headers: Headers, id: string) {
  const users = await listUsers(auth, headers);
  return users.find((user) => user.id === id);
}

export function adminRoutes(auth: Auth) {
  // Given to each POST route: mounted at "/", a `use` would also guard /mcp and /api/auth.
  const sameOrigin = csrf({ origin: new URL(auth.options.baseURL).origin });

  return new Hono<{ Variables: WebVariables }>()
    .get(NAV_PATHS.users, async (c) => {
      const access = await requireAdmin(c);
      if ("response" in access) return access.response;
      const users = await loadUsers(auth, c.get("db"), access.admin, c.req.raw.headers);
      return c.html(<UsersPage view={access.view} users={users} />);
    })
    .post("/admin/users", sameOrigin, async (c) => {
      const access = await requireAdmin(c);
      if ("response" in access) return access.response;
      const { view, admin } = access;
      const db = c.get("db");
      const headers = c.req.raw.headers;

      const form = EmailForm.safeParse(await c.req.parseBody());
      if (!form.success) {
        const users = await loadUsers(auth, db, admin, headers);
        return c.html(<UsersPage view={view} users={users} error="invalidEmail" />, 400);
      }
      const { email } = form.data;
      const password = generatePassword();
      try {
        await auth.api.createUser({ body: { email, password, name: email }, headers });
      } catch (error) {
        if (!(error instanceof APIError)) throw error;
        const users = await loadUsers(auth, db, admin, headers);
        return c.html(<UsersPage view={view} users={users} error="emailTaken" />, 400);
      }
      const users = await loadUsers(auth, db, admin, headers);
      return c.html(
        <UsersPage view={view} users={users} notice={{ kind: "created", email, password }} />,
      );
    })
    .post("/admin/users/:id/reset", sameOrigin, async (c) => {
      const access = await requireAdmin(c);
      if ("response" in access) return access.response;
      const { view, admin } = access;
      const db = c.get("db");
      const headers = c.req.raw.headers;

      const id = UserId.safeParse(c.req.param("id"));
      const target = id.success ? await findUser(auth, headers, id.data) : undefined;
      if (target === undefined) {
        const users = await loadUsers(auth, db, admin, headers);
        return c.html(<UsersPage view={view} users={users} error="notFound" />, 404);
      }
      // The new password also ends the user's sessions and MCP access (src/auth/mcp.ts). If that is
      // the admin's own session, nothing can be read after it, so the list is loaded first.
      const users = await loadUsers(auth, db, admin, headers);
      const password = generatePassword();
      await auth.api.setUserPassword({ body: { userId: target.id, newPassword: password }, headers });
      return c.html(
        <UsersPage
          view={view}
          users={users}
          notice={{ kind: "reset", email: target.email, password }}
        />,
      );
    })
    .post("/admin/users/:id/delete", sameOrigin, async (c) => {
      const access = await requireAdmin(c);
      if ("response" in access) return access.response;
      const { view, admin } = access;
      const db = c.get("db");
      const headers = c.req.raw.headers;

      const id = UserId.safeParse(c.req.param("id"));
      const target = id.success ? await findUser(auth, headers, id.data) : undefined;
      if (target === undefined) {
        const users = await loadUsers(auth, db, admin, headers);
        return c.html(<UsersPage view={view} users={users} error="notFound" />, 404);
      }
      if (target.role === "admin") {
        const users = await loadUsers(auth, db, admin, headers);
        return c.html(<UsersPage view={view} users={users} error="adminCannotDelete" />, 400);
      }
      // The user's projects and sessions are removed with the user.
      await auth.api.removeUser({ body: { userId: target.id }, headers });
      return c.redirect(NAV_PATHS.users, 303);
    });
}
