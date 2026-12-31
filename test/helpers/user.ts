import type { Db } from "../../src/db/contract.js";

/** A row in "user" without a password, for tests of services that reference a user. */
export async function addUser(db: Db, id: string, isAdmin = false): Promise<void> {
  await db.query(
    `insert into "user" (id, name, email, "emailVerified", role) values ($1, $1, $2, false, $3)`,
    [id, `${id}@example.com`, isAdmin ? "admin" : "user"],
  );
}
