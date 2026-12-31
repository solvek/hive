# Architecture

## Stack
| Layer | Choice | Why |
| --- | --- | --- |
| Hosting | Cloudflare Workers (free) with static assets | does not sleep, own domain, one deploy command |
| Database | Cloudflare D1 (SQLite), plain SQL migrations, no ORM | free, local emulation, one writer makes claiming safe |
| OAuth storage | Workers KV | required by the OAuth library |
| Web | Hono, server-rendered JSX, a little vanilla JS | no SPA build, one component for every context, little code |
| MCP | `@modelcontextprotocol/server` (TypeScript SDK v2), stateless `createMcpHandler` | serves 2026-07-28 and 2025-era clients on one endpoint |
| MCP auth | `@cloudflare/workers-oauth-provider` 1.x | OAuth with the site's own sign-in; CIMD and dynamic registration |
| Validation | Zod | |
| Tests | Vitest with `@cloudflare/vitest-plugin` | runs in the Workers runtime against a local D1 |

One package, no monorepo.

## Free plan limits (checked 2026-12-31)
- Workers: 100,000 requests a day, **10 ms CPU** per request.
- D1: 5 million rows read and **100,000 rows written** a day, 500 MB per database. Queries fail when a daily limit is reached; it resets at 00:00 UTC.
- KV: 100,000 reads and **1,000 writes** a day.
- A custom domain needs its zone on Cloudflare.

An hourly heartbeat of an agent costs one request and one row, so it fits with a wide margin. The limits that matter: creating very many pages in one day (each page is a row), and frequent OAuth token refreshes (set the access token lifetime to 24 hours).

Rejected: Vercel Hobby with Neon (two vendors, database wakes from sleep), Supabase free (pauses after a week without activity), Render free (sleeps, free Postgres expires).

## Layout
```
src/core       pure domain: keys, references, ranges, progress; no I/O
src/db         SQL only
src/services   use cases with permission checks; the only API of web and MCP
src/auth       passwords, sessions, OAuth
src/mcp        tools and the compact text format
src/web        routes, components, i18n, styles
migrations     D1 SQL
```

## Data model
| Table | Columns |
| --- | --- |
| `users` | id, email (unique), password_hash, is_admin |
| `sessions` | token_hash, user_id, expires_at |
| `projects` | id, owner_id, key (unique), name, paused |
| `statuses` | project_id, position, name |
| `chapters` | id, project_id, key (unique in project), name, priority (0 low, 1 normal, 2 high), page_count |
| `pages` | chapter_id, number, status (position), batch_id — `WITHOUT ROWID`, primary key (chapter_id, number) |
| `batches` | id, chapter_id, user_id, ref, session_name, harness, version, session_attrs (JSON), expires_at |
| `attributes` | project_id, chapter_id (0 = project), page (0 = none), name, value |
| `chapter_counts` | chapter_id, status, pages, busy — kept by triggers |

Lists and progress bars read `chapter_counts`, never all pages.

**Keys** match `[a-z0-9]{1,6}` (no dash: it is the separator). References: `proj`, `proj-ch`, `proj-ch-12`, `proj-ch-45-84,108,168-190`.

**Claiming** is one `UPDATE ... RETURNING` statement over the free pages (the range list is passed as one JSON parameter and read with `json_each`), so two agents can never take the same page. No free pages or a paused project means no batch.

**Expiry:** a batch lives 60 minutes from the last `keep`. Expired batches are freed lazily by one indexed statement before claims and reads; no scheduled job.

## MCP
Few tools, short descriptions, plain compact text instead of JSON. A test keeps the whole `tools/list` answer under 8,000 characters.

| Tool | Arguments | Does |
| --- | --- | --- |
| `list` | ref?, counts?, attrs? | projects, or chapters of a project |
| `pages` | ref, status?, min_priority?, attrs?, counts?, limit? | pages of a chapter or batch |
| `define` | project, name?, statuses?, chapters?, priority?, paused? | creates or changes a project and its chapters |
| `set` | ref, attrs, status? | attributes and status of entities |
| `claim` | ref, size or range, status?, min_priority?, session | takes free pages, returns the batch reference |
| `keep` | batches | heartbeat |
| `release` | batch, updates? | frees pages, optionally setting status and attributes per range |

`attrs` is omitted (none), a list of names, `"*"` (all with values) or `"?"` (names only).

Example answer:
```
scan-f12 120p new:40 done:80
1-80 done
81-100 new busy
101-120 new
```

**Session information.** `claim` accepts `session: {name, harness, version, attrs}`. What is missing comes from the MCP client info (sent on every request by 2026-07-28 clients, only at initialization by older ones) and from the OAuth client name.

## Web and accounts
- Cookie sessions (`HttpOnly`, `Secure`, `SameSite=Lax`), origin check on every form, login rate limit.
- Passwords: generated ones are 16 random characters and shown once. Hash: PBKDF2-SHA256 with a server secret. **To verify on the deployed site:** hashing may exceed 10 ms CPU; then it moves into a Durable Object, which gets 30 s CPU on the free plan too.
- Changing or resetting a password ends the user's sessions and OAuth grants.
- Attribute values are untrusted: always escaped; only `http` and `https` URLs become links.
- Languages: typed dictionaries (`uk` and `pl` must satisfy the type of `en`, so a missing string does not compile); chosen by cookie, else `Accept-Language`.
- Themes: CSS variables, `prefers-color-scheme`, a switch stored in a cookie.

## Deployment
`.env` (see `.env.example`) holds everything about one deployment. A script writes the ignored `wrangler.deploy.jsonc` from it, applies D1 migrations, deploys and creates the superadmin on the first run. Secrets go to `wrangler secret`.

## Defaults where the brief is silent
The owner can change any of them.
- Project keys are unique across all users, so references are never ambiguous.
- "Completed" means the last status. Agents may set any status, including an earlier one.
- The priority shown for a project is the highest priority of its chapters.
- Projects are created and edited through MCP; the web only deletes, pauses and changes priority.
- A claim takes the free pages of the requested range; the answer lists what was taken.
- Deleting a user deletes their projects; the confirmation says how many.

## Sources
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/pricing/
- https://developers.cloudflare.com/kv/platform/pricing/
- https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
- https://developers.cloudflare.com/durable-objects/platform/limits/
- https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28
- https://github.com/cloudflare/workers-oauth-provider
