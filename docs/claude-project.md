# Running the plan as a Claude project

## Create
1. Open https://claude.ai/code/projects/browse, **New project**.
2. Name: `Hive`. Goal: `Implement Hive by docs/plan.md`.
3. Context: only the repository `solvek/hive`. Keep **Project coordinator** on.

## Settings
| Setting | Value |
| --- | --- |
| General, Coordinator | Sonnet 5.6 |
| General, Threads | Sonnet 5.6, effort medium |
| Environment | Default (it reaches the npm registry; tests need nothing else) |

The coordinator can pick another model for a single thread when the task says so; the documentation does not offer a per-thread effort, so every thread runs at the project effort and S8 gets high effort through the `reviewer` agent in `.claude/agents`.

## Project instructions (General → Project instructions)
```text
Hive is an open-source service that coordinates AI agents. Repository solvek/hive; docs/plan.md is the plan, AGENTS.md has the rules.

Coordinator:
- Start the sessions of docs/plan.md yourself, in dependency order; run sessions that can go in parallel together (at most 3 threads). Start the next one as soon as its dependencies are done. Do not wait for my go-ahead between sessions.
- Start each thread with the model the plan names (say it in the task).
- A thread brief is short: "Do session S<n> of docs/plan.md", plus only what earlier reports say it must know. Do not restate the documents.
- Post one short line when a session ends. Record finished sessions in project memory.
- Ask me only about: accounts, tokens, domain or anything paid; a change to docs/requirements.md; deleting data; a session that failed twice.
- Write to me in Ukrainian.

Threads:
- Work directly in main: no branches, no pull requests. git pull --rebase and pnpm check before every push.
- Stay inside the paths your session owns. Report in at most 5 lines.
```

## First message to the coordinator
```text
Read docs/plan.md and start wave 1 (S1 with Opus 5.6, S2 with Sonnet 5.6). Then continue the plan on your own.
```
If the project proposes threads of its own when created, dismiss them.

Source: https://code.claude.com/docs/en/claude-projects
