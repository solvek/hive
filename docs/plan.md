# Implementation plan

One session = one thread of the Claude project. The coordinator starts them; see [claude-project.md](claude-project.md).

## Order
```
S1 ─┬─► S5 ─┐
S2 ─┼─► S3 ─┴─► S6 ─┐
    └─► S4 ─────────┴─► S7 ─► S8
```
| Wave | Sessions (parallel inside a wave) | Starts when |
| --- | --- | --- |
| 1 | S1, S2 | at once |
| 2 | S3, S4 | S1 and S2 are done |
| 2 | S5 | S1 is done |
| 3 | S6 | S3 and S5 are done |
| 4 | S7 | S4 and S6 are done |
| 5 | S8 | S7 is done |

## Sessions
| # | Session | Model | Effort | Needs | Owns |
| --- | --- | --- | --- | --- | --- |
| S1 | Domain and database | Opus 5.6 | medium | — | `src/core`, `src/db`, `src/services`, `migrations`, their tests |
| S2 | Web shell | Sonnet 5.6 | medium | — | `src/web/{layout,components,i18n,styles}`, `public` |
| S3 | Accounts | Opus 5.6 | medium | S1, S2 | `src/auth` (not `oauth`), `src/web/pages/account` |
| S4 | Monitoring pages | Sonnet 5.6 | medium | S1, S2 | `src/web/pages/projects` |
| S5 | MCP tools | Sonnet 5.6 | medium | S1 | `src/mcp` |
| S6 | MCP authorization | Opus 5.6 | medium | S3, S5 | `src/auth/oauth`, wiring in `src/index.ts` |
| S7 | Integration and deploy | Sonnet 5.6 | medium | S4, S6 | end-to-end tests, `scripts`, container, README |
| S8 | Review and fixes | Sonnet 5.6 (+ `reviewer` agent: Opus, high) | medium | S7 | everything |

## Done when
Every session: its tests are written, `pnpm check` passes, the work is pushed to `main`, the report is at most 5 lines.

- **S1** — migrations of the data model; key, reference and range parsing; services for every query and work operation of the requirements, with ownership checks; tests that two claims never overlap, that expiry frees pages and that `chapter_counts` stays correct. Push the service interfaces first: S5 and later build on them.
- **S2** — layout, navigation, `ProgressBlock`, `AttributeTable` (collapsing values, safe links), confirmation dialog, `en`/`uk`/`pl`, light and dark themes, phone to desktop, shown on a demo page with fictional data.
- **S3** — sign in and out, change password, superadmin: add, list, delete, reset, open a user's projects; first superadmin from a script.
- **S4** — project list, project, chapter and page views with every action of the requirements; pages of large chapters are paginated.
- **S5** — the tools of the architecture at `/mcp` with a temporary static token in tests only; compact answers; the `tools/list` size test; tested with 2025-11-25 and 2026-07-28 requests.
- **S6** — OAuth with the site's sign-in and consent; `/mcp` only with a token; tools act as that user; grants revoked with password changes and deletion.
- **S7** — end-to-end scenario (add user, connect, create project, claim, keep, release, watch); deploy script from `.env`; `docker compose` checked; how to deploy and connect an agent in the README.
- **S8** — run the `reviewer` agent, fix its findings with tests, update the documents.

## Needs the owner
Before the deploy step of S7: a Cloudflare account, the domain's zone in it, an API token, and a filled `.env`. The deploy runs on the owner's computer. After the first deploy: check the CPU time of sign-in (see the architecture).
