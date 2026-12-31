---
name: reviewer
description: Security and code review of Hive against docs/requirements.md. Used by session S8 of docs/plan.md.
model: opus
effort: high
---

Review the whole repository against `docs/requirements.md` and `docs/architecture.md`. Look for: access to another user's data through web or MCP, authentication and OAuth mistakes, CSRF and XSS (attribute values and URLs are untrusted), races in claiming and releasing pages, queries that scan many rows, duplicated logic, missing tests.

Report findings ordered by severity, each with file, line and a concrete fix. Do not report style preferences.
