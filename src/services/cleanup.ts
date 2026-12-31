/** The daily removal of rows that nothing reads any more. Open client registration lets anyone add rows. */
import type { Db } from "../db/contract.js";

const STATEMENTS = [
  `delete from verification where "expiresAt" < now()`,
  `delete from session where "expiresAt" < now()`,
  `delete from "oauthAccessToken" where "expiresAt" < now()`,
  `delete from "oauthRefreshToken" where "expiresAt" < now()`,
  `delete from "rateLimit" where "lastRequest" < (extract(epoch from now() - interval '1 day') * 1000)::bigint`,
  `delete from "oauthClient" c
   where c."createdAt" < now() - interval '1 day'
     and not exists (select 1 from "oauthConsent" x where x."clientId" = c."clientId")
     and not exists (select 1 from "oauthRefreshToken" x where x."clientId" = c."clientId")
     and not exists (select 1 from "oauthAccessToken" x where x."clientId" = c."clientId")`,
];

export async function cleanup(db: Db): Promise<void> {
  for (const statement of STATEMENTS) await db.query(statement);
}
