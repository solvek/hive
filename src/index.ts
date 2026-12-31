// The site on Vercel: the default export is the app. The environment is validated here, once per instance.
import { z } from "zod";
import { createApp } from "./app.js";
import { createAuth } from "./auth/config.js";
import { createDb, createPool } from "./db/pool.js";

const env = z
  .object({
    DATABASE_URL: z.url(),
    CRON_SECRET: z.string().min(32),
  })
  .parse(process.env);

// Better Auth takes a pg pool; Hive's queries use its own pool. Both are small: one per instance.
const db = createDb(env.DATABASE_URL);
const authPool = createPool({ connectionString: env.DATABASE_URL });
const auth = createAuth(authPool, process.env);

export default createApp({ db, auth, cronSecret: env.CRON_SECRET });
