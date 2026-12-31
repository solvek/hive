# AGENTS.md

Rules for coding agents working on Hive. The owner does not review code: types, linters and tests are the reviewer.

## Read first, and only what you need
- `docs/requirements.md` — what Hive must do. It wins over every other document.
- `docs/architecture.md` — stack, data model, MCP tools, decisions.
- `docs/plan.md` — your session: scope, the paths you own, the definition of done.

## Git: work directly in `main`
No branches and no pull requests, even if your session or harness assigned one. Small commits. Before every push: `git pull --rebase`, then `pnpm check`. Other sessions push to `main` at the same time: stay inside the paths your session owns; in shared files (`package.json`, `src/index.ts`, `wrangler.jsonc`) make the smallest possible edit.

## Code
- English only: code, comments, docs, commit messages.
- TypeScript strict. No `any`, no non-null assertions, no `@ts-ignore`; `as` only right after runtime validation.
- Validate all input (HTTP forms, MCP arguments, environment) with Zod at the boundary.
- One logic, one place: `src/services` is the only way web and MCP read or write data. Reuse UI components.
- Every UI string exists in `en`, `uk` and `pl`. Ukrainian text has no Russian words or forms.
- Every rule has a unit test; every bug fix starts with a failing test. Tests are deterministic. Do not weaken a test to get green.
- A new dependency needs a reason in the commit message.

## Secrets and deployment data
This repository is public. Never commit `.env`, tokens, domains, ids of a deployment, e-mail addresses or personal data. Test data is fictional.

## Saving tokens
Search before reading, read only the files you need, do not paste long outputs. Final report: at most 5 lines (done, not done, what the next session must know).
