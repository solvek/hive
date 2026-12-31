# Implementation plan

33 tasks, one thread each: 25 on Haiku 5.5, 7 on Sonnet 5.6, 1 on Opus 5.6. The coordinator starts them; see [claude-project.md](claude-project.md).

## How the cheap model is kept safe
- The hard parts are fixed in advance: types and signatures (`src/**/contract.ts`), the schema (`migrations/0001_hive.sql`), the claim statements (`tasks/claim.sql`).
- The first task of a new kind (auth, page, MCP tool) goes to a stronger model, which leaves a short recipe in `docs/recipes/`; Haiku copies it.
- A card names the files to read and to create, and the tests to write. Tasks do not share files.
- Stronger models check the result: T14 after the services, T31 end to end, T33 review.

## Order
A task starts when everything in "Needs" is done. "Wave" is the earliest step it can run in. At most 4 threads at a time.

| Task | What | Model | Needs | Wave |
| --- | --- | --- | --- | --- |
| [T01](tasks/T01.md) | Database client, migrations, test database | Haiku 5.5 | — | 1 |
| [T02](tasks/T02.md) | Better Auth configuration and tables | Sonnet 5.6 | T01 | 2 |
| [T03](tasks/T03.md) | Keys and references | Haiku 5.5 | — | 1 |
| [T04](tasks/T04.md) | Progress numbers | Haiku 5.5 | — | 1 |
| [T05](tasks/T05.md) | Password generator | Haiku 5.5 | — | 1 |
| [T06](tasks/T06.md) | Choosing the interface language | Haiku 5.5 | — | 1 |
| [T07](tasks/T07.md) | Creating a project | Haiku 5.5 | T01, T02, T03 | 3 |
| [T08](tasks/T08.md) | Changing a project | Haiku 5.5 | T07 | 4 |
| [T09](tasks/T09.md) | Reading projects and chapters | Haiku 5.5 | T04, T07 | 4 |
| [T10](tasks/T10.md) | Delete, pause, priority | Haiku 5.5 | T07 | 4 |
| [T11](tasks/T11.md) | Attributes | Haiku 5.5 | T07 | 4 |
| [T12](tasks/T12.md) | Listing pages, setting status | Haiku 5.5 | T07 | 4 |
| [T13](tasks/T13.md) | Claim, keep, release | Sonnet 5.6 | T07 | 4 |
| [T14](tasks/T14.md) | Checkpoint: services | Sonnet 5.6 | T08, T09, T10, T11, T12, T13 | 5 |
| [T15](tasks/T15.md) | Layout, themes, client script | Haiku 5.5 | T06 | 2 |
| [T16](tasks/T16.md) | ProgressBlock | Haiku 5.5 | T04, T15 | 3 |
| [T17](tasks/T17.md) | AttributeTable and ConfirmButton | Haiku 5.5 | T15 | 3 |
| [T18](tasks/T18.md) | Sign in, sign out, change password | Sonnet 5.6 | T02, T15 | 3 |
| [T19](tasks/T19.md) | User administration | Haiku 5.5 | T05, T09, T17, T18 | 5 |
| [T20](tasks/T20.md) | Project list page | Haiku 5.5 | T09, T16, T17 | 5 |
| [T21](tasks/T21.md) | Project page | Haiku 5.5 | T09, T10, T16, T17 | 5 |
| [T22](tasks/T22.md) | Chapter page | Haiku 5.5 | T09, T10, T12, T16, T17 | 5 |
| [T23](tasks/T23.md) | Page details | Haiku 5.5 | T12, T17 | 5 |
| [T24](tasks/T24.md) | MCP endpoint, compact format, `list` | Sonnet 5.6 | T09 | 5 |
| [T25](tasks/T25.md) | MCP tool `pages` | Haiku 5.5 | T12, T24 | 6 |
| [T26](tasks/T26.md) | MCP tool `define` | Haiku 5.5 | T08, T24 | 6 |
| [T27](tasks/T27.md) | MCP tool `set` | Haiku 5.5 | T11, T12, T24 | 6 |
| [T28](tasks/T28.md) | MCP tools `claim`, `keep`, `release` | Haiku 5.5 | T13, T24 | 6 |
| [T29](tasks/T29.md) | MCP authorization | Opus 5.6 | T18, T24 | 6 |
| [T30](tasks/T30.md) | Application wiring | Haiku 5.5 | T19, T20, T21, T22, T23, T29 | 7 |
| [T31](tasks/T31.md) | End-to-end scenario | Sonnet 5.6 | T25, T26, T27, T28, T30 | 8 |
| [T32](tasks/T32.md) | Release workflow and deploy instructions | Haiku 5.5 | T31 | 9 |
| [T33](tasks/T33.md) | Security and code review | Sonnet 5.6 | T14, T32 | 10 |

## Fixes after the review (T33)
Cards for the smaller findings. They share files, so run F8 last and at most one of F2 and F7 at a time.

| Task | What | Model |
| --- | --- | --- |
| [F1](tasks/F1.md) | Limits on agent input | Haiku 5.5 |
| [F2](tasks/F2.md) | Fewer queries on large data | Sonnet 5.6 |
| [F3](tasks/F3.md) | `define` on a key that is taken | Haiku 5.5 |
| [F4](tasks/F4.md) | Limit guesses of the current password | Sonnet 5.6 |
| [F5](tasks/F5.md) | Security headers | Haiku 5.5 |
| [F6](tasks/F6.md) | No redirect to a client nobody trusts | Sonnet 5.6 |
| [F7](tasks/F7.md) | Say what an MCP answer left out | Haiku 5.5 |
| [F8](tasks/F8.md) | One place for repeated code | Haiku 5.5 |

## Escalation
A Haiku task that fails twice, or reports that the card is wrong, is started again on Sonnet 5.6 with the report. If Sonnet fails, ask the owner.

## Needs the owner
Before the first release (T32):
- a Vercel account (Hobby) and a project;
- a free Supabase project (region Frankfurt) and its two pooler connection strings;
- the domain name and one DNS record where its DNS is;
- the values of `.env.example` set in Vercel, and the deploy secrets in GitHub;
- a yes or no to releasing by tag (see the architecture).
