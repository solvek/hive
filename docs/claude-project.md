# Running the plan as a Claude project

## Create
1. Open https://claude.ai/code/projects/browse, **New project**.
2. Name: `Hive`. Goal: `Implement Hive by docs/plan.md`.
3. Context: only the repository `solvek/hive`. Keep **Project coordinator** on.

## Settings
| Setting | Value |
| --- | --- |
| General, Coordinator | Sonnet 5.6 |
| General, Threads | **Haiku 5.5, effort high** |
| Environment | Default |

Most tasks run on the default. For the others the coordinator asks for the model in the task, as the documentation describes. If Haiku 5.5 is not in the Threads list, set Sonnet 5.6, effort medium, and replace the model line in the instructions below with: "For Haiku tasks, do the work through the `builder` agent."

## Project instructions (General → Project instructions)
```text
Hive is an open-source service that coordinates AI agents. Repository solvek/hive; docs/plan.md lists the tasks, one card each in docs/tasks/.

Coordinator:
- Start tasks yourself as soon as their "Needs" are done, at most 4 at a time, one thread per task. Do not wait for my go-ahead between tasks.
- The thread uses the model of the card (default Haiku; say "use Sonnet 5.6" or "use Opus 5.6" for the others).
- The brief is one line: "Do docs/tasks/T<nn>.md as docs/tasks/README.md says", plus only what an earlier report says it must know. Do not restate documents.
- A Haiku task that fails twice: start it again on Sonnet 5.6 with the report.
- Keep the list of finished tasks in project memory. Post one short line per wave.
- Never deploy and never create release tags. Ask me only about: accounts, tokens, domain or anything paid; a change to docs/requirements.md; deleting data; a task Sonnet also failed.
- Write to me in Ukrainian.

Threads:
- Work directly in main: no branches, no pull requests. git pull --rebase and pnpm check before every push.
- Touch only the files of your card. Report in at most 3 lines.
```

## First message to the coordinator
```text
Read docs/plan.md and start every task that has no unmet "Needs". Then continue the plan on your own.
```
If the project proposes threads of its own when created, dismiss them.

## Cost
Haiku 5.5 is many times cheaper per token when a prompt stays under 100,000 tokens, which the small cards are meant to keep.

Sources: https://code.claude.com/docs/en/claude-projects, https://www.anthropic.com/claude/haiku
