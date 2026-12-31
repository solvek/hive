// Creates the first admin, ADMIN_EMAIL, and prints the password once.
import { fileURLToPath } from "node:url";
import pg from "pg";
import { z } from "zod";
import { type Auth, createAuth } from "../src/auth/config.js";
import { generatePassword } from "../src/core/password.js";

/** Returns the new admin's password, or null when an admin already exists. */
export async function bootstrapAdmin(
  auth: Auth,
  pool: pg.Pool,
  email: string,
): Promise<string | null> {
  const admins = await pool.query(`select 1 from "user" where role = 'admin' limit 1`);
  if (admins.rows.length > 0) {
    return null;
  }
  const password = generatePassword();
  // A server call without headers needs no admin session.
  await auth.api.createUser({ body: { email, password, name: "Admin", role: "admin" } });
  return password;
}

async function main(): Promise<void> {
  const env = z.object({ DATABASE_URL: z.url(), ADMIN_EMAIL: z.email() }).parse(process.env);
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 1 });
  try {
    const password = await bootstrapAdmin(createAuth(pool, process.env), pool, env.ADMIN_EMAIL);
    console.log(
      password === null
        ? "An admin already exists."
        : `Created ${env.ADMIN_EMAIL}. Password, shown only now: ${password}`,
    );
  } finally {
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
