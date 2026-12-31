// Applies pending migrations. Uses the session pooler when MIGRATIONS_DATABASE_URL is set.
import { z } from "zod";
import { createDb, migrate } from "../src/db/pool.js";

const env = z
  .object({
    MIGRATIONS_DATABASE_URL: z.url().optional(),
    DATABASE_URL: z.url().optional(),
  })
  .parse(process.env);
const url = env.MIGRATIONS_DATABASE_URL ?? env.DATABASE_URL;
if (url === undefined) {
  throw new Error("Set MIGRATIONS_DATABASE_URL or DATABASE_URL");
}

const db = createDb(url);
try {
  const applied = await migrate(db);
  console.log(applied.length === 0 ? "No pending migrations." : `Applied: ${applied.join(", ")}`);
} finally {
  await db.close();
}
