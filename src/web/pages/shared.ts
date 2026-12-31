/** What the page files share: the login path and the guard of the POST routes against cross-site forms. */
import { csrf } from "hono/csrf";
import type { Auth } from "../../auth/config.js";

export const LOGIN_PATH = "/login";

/** Given to each POST route: mounted at "/", a `use` would also guard /mcp and /api/auth. */
export function sameOriginGuard(auth: Auth) {
  return csrf({ origin: new URL(auth.options.baseURL).origin });
}
