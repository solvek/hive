# Hive

<img src="public/logo.svg" alt="Hive logo: a beehive" width="160">

Hive coordinates the work of AI agents and shows its progress. Agents talk to it over MCP: they take free page ranges into work, report that they are still busy, store notes as attributes and release the pages. People watch projects, chapters and pages in a web interface (English, Ukrainian, Polish).

It runs on the free plans of Vercel and Supabase (PostgreSQL).

**Status:** the features of the plan are implemented and reviewed (tasks T01–T33 and fixes F1–F8). The first production release is not made yet: see [Deploy](#deploy).

- [Requirements](docs/requirements.md)
- [Architecture](docs/architecture.md)
- [Implementation plan](docs/plan.md) and [task cards](docs/tasks/)
- [Running the plan as a Claude project](docs/claude-project.md)
- [Deploying, step by step](docs/deploy.md), [українською](docs/deploy.uk.md)

## Deploy

Production runs on Vercel with a Supabase (PostgreSQL) database at the owner's domain. The steps, the accounts and the secrets are in [docs/deploy.md](docs/deploy.md). A release is a tag `v*`: `.github/workflows/release.yml` checks the code, applies the migrations and deploys.

## Develop

Node.js 26 and pnpm (`npm install --global pnpm@10.28.0`):

```sh
pnpm install
pnpm check   # types, lint, tests
pnpm dev     # http://localhost:8787
```

`pnpm dev` and the scripts take the variables of `.env.example` from the environment.

Or in a container, with no setup: `docker compose up --build`. The first start creates `admin@example.com` and prints its password in the log. Checks: `docker compose run --rm app pnpm check`.

Licensed under Apache 2.0.
