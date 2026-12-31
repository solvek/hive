# How to do a task

1. Read `AGENTS.md`, your card `docs/tasks/T<nn>.md` and the files it lists. Read nothing else unless the code does not compile without it.
2. Write the tests of the card first, then the code. Database tests use `testDb` from `test/helpers/db.ts`.
3. Signatures come from the contract files. Do not change a contract, a migration or another task's file; if the card cannot be done that way, stop and say why.
4. Add no dependency.
5. `git pull --rebase && pnpm check`, commit as `T<nn>: ...`, push to `main`.
6. Two failed attempts at the same error: stop and report it. Never skip or weaken a test.

Report in at most 3 lines: done or not, and what the next task must know.
