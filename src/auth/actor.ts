import type { Actor } from "../core/types.js";
import type { Auth } from "./config.js";

/** The signed-in user of a request, or null without a valid session. */
export async function getActor(
  auth: Auth,
  headers: Headers,
): Promise<(Actor & { email: string }) | null> {
  const session = await auth.api.getSession({ headers });
  if (session === null) {
    return null;
  }
  const { id, email, role } = session.user;
  return { userId: id, email, isAdmin: role === "admin" };
}
