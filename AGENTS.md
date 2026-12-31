# AGENTS.md

Rules for coding agents working on Hive. The owner does not review code: types, linters and tests are the reviewer.

## Read first, and only what you need
- `docs/requirements.md` — what Hive must do. It wins over every other document.
- `docs/architecture.md` — stack, data model, MCP tools, decisions.
- `docs/tasks/README.md` and your card `docs/tasks/T<nn>.md` — scope, files, tests. `docs/plan.md` lists all tasks.

## Git: work directly in `main`
No branches and no pull requests, even if your session or harness assigned one. Small commits. Before every push: `git pull --rebase`, then `pnpm check`. Other tasks push to `main` at the same time: touch only the files of your card.

## Releases and the database
Never run `vercel deploy`, never create release tags, never connect to the production database: releasing is the owner's.
Tests need PostgreSQL in `DATABASE_URL` (`docker compose` provides it). In a Claude cloud session: `service postgresql start`, then `su postgres -c "psql -c \"create role hive login password 'hive' createdb\""`, `su postgres -c "createdb -O hive hive"`, and `DATABASE_URL=postgres://hive:hive@127.0.0.1:5432/hive`.

## Code
- Relative imports end in `.js`.
- English only: code, comments, docs, commit messages. The one exception is `docs/deploy.uk.md`, the owner's Ukrainian copy of `docs/deploy.md`: change both together.
- TypeScript strict. No `any`, no non-null assertions, no `@ts-ignore`; `as` only right after runtime validation.
- Validate all input (HTTP forms, MCP arguments, environment) with Zod at the boundary.
- One logic, one place: `src/services` is the only way web and MCP read or write data. Reuse UI components.
- Every UI string exists in `en`, `uk` and `pl`. Ukrainian text has no Russian words or forms.
- Every rule has a unit test; every bug fix starts with a failing test. Tests are deterministic. Do not weaken a test to get green.
- Dependencies are already chosen; a new one needs a reason in the commit message.

## Secrets and deployment data
This repository is public. Never commit `.env`, tokens, domains, ids of a deployment, e-mail addresses or personal data. Test data is fictional.

## Saving tokens
Search before reading, read only the files you need, do not paste long outputs. Final report: at most 3 lines.
