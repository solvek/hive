# Hive

<img src="public/logo.svg" alt="Hive logo: a beehive" width="160">

Hive coordinates the work of AI agents and shows its progress. Agents talk to it over MCP: they take free page ranges into work, report that they are still busy, store notes as attributes and release the pages. People watch projects, chapters and pages in a web interface (English, Ukrainian, Polish).

It runs on the free plans of Vercel and Supabase (PostgreSQL).

**Status:** skeleton and plan. The features are not implemented yet.

- [Requirements](docs/requirements.md)
- [Architecture](docs/architecture.md)
- [Implementation plan](docs/plan.md) and [task cards](docs/tasks/)
- [Running the plan as a Claude project](docs/claude-project.md)
- [Deploying, step by step](docs/deploy.md)

## Develop

Node.js 22 or newer and pnpm (`corepack enable`):

```sh
pnpm install
pnpm check   # types, lint, tests
pnpm dev     # http://localhost:8787
```

Or in a container: `docker compose up --build`, and `docker compose run --rm app pnpm check`.

Licensed under Apache 2.0.
