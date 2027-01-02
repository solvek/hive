# Requirements

The owner's brief, translated from Ukrainian. Change it only when the owner asks.

Hive coordinates the work of agents and monitors progress. It has a web interface and an MCP server with authorization. Agents work with Hive through MCP, spending as few tokens as possible.

## General
1. The project language is English.
2. TypeScript.
3. Covered by unit tests.
4. Interface languages: English, Ukrainian, Polish.
5. Light and dark themes.
6. No duplicated logic: some blocks repeat in different contexts.
7. Fast data retrieval.
8. Works well on phones, tablets and desktops.
9. Logo: a beehive; the site has a favicon with the same picture.
10. Free hosting of the site and the database; own domain.
11. Can be tested locally in a test container.
12. Data of a concrete deployment lives in `.env`, not in git.
13. MCP is served at `<site>/mcp`.

## Users
1. There is one superadmin.
2. A user has an e-mail (login) and a password.
3. The superadmin adds a user by e-mail; the system generates a password and shows it to the superadmin.
4. Users sign in and can change their password.
5. The superadmin can list users.
6. The superadmin can delete a user, with confirmation (except the superadmin).
7. The superadmin can reset a password to a new random one.
8. The superadmin can open another user's projects (as their own).
9. MCP authorization goes through the site.

## Projects
1. A user has any number of projects.
2. A user can delete a project; the system asks to confirm.
3. A project consists of chapters.
4. Projects and chapters have a unique key (chapters: unique within the project):
   - at most 6 characters;
   - easy to remember;
   - entities are identified with dashes: `project-chapter-page`, `project-chapter`, and `myproj-ch3-45-84,108,168-190` identifies a batch.
5. Projects and chapters also have full names of any length.
6. Pages have numbers.
7. Every project, chapter and page has attributes: a name (free text, unique for the entity) and a value (free text). Agents use them to keep information for other agents.
8. Every chapter has a fixed number of pages.
9. On creation a project defines the sequence of statuses every page goes through, for example "Not started", "Downloaded", "Marked up", "Recognized", "Uploaded".
10. Agents can create and modify projects.

## Queries
Optimized both for agents and for the web interface:
1. List of projects.
2. List of chapters of a project.
3. Pages of a chapter.
4. Pages can be identified by numbers or ranges (a batch), for example `4, 10-25, 64, 188-658`.
5. Pages can be selected by status.
6. Pages can be filtered by the minimum priority of chapters.
7. A query may ask for attributes: none; a given list; all with values; all names without values.
8. A result may optionally include the total number of pages of a project or chapter, and how many are in each status.

## Work
1. An agent can modify attributes.
2. An agent can take a range of currently free pages into work:
   - reliably: several agents must not change the occupation of a page at once;
   - at least once an hour it reports that the range is still taken;
   - without a report for an hour the range is freed;
   - the agent releases the range and may change attributes and statuses of the pages.
3. Batches in work are a separate table.
4. An agent can take the next batch in one call without naming a project: by the kind of work (the status of the pages), higher priority first; paused projects give nothing.
5. A project may mark several statuses as final (finished); pages in them are not given out as new work.
6. An agent can set statuses and attributes of many chapters or ranges in one call.
7. Chapters can be filtered by status.
8. A chapter nobody has worked on can be deleted or get another page count.

## Monitoring
**History:** every half hour in which the statuses of a chapter changed, Hive records how many of its pages are in each status; a half hour without a record kept the previous values. The last 24 hours are kept, the older records are overwritten.

**Project list:** code and name, priority, overall progress (total pages; pages in work and %; pages in each status and %; a progress bar of completed pages with %). A click opens the project.

**Batches:** a section beside the projects with two lists. In work: pages, chapter and project (all clickable), the session working on each, stage, priority, when it was taken, its last report and when it runs out. Recent: the latest 100 ended batches of the user with the same data and what became of each: completed, rejected with the agent's reason, or expired. Older records are deleted.

**Project:** overall progress; a chart of the last 24 hours, the sum over its chapters, as on the chapter page (its time is Kyiv time); chapters with their progress; attribute table (long values collapse and expand, URLs are clickable); delete; pause (no new batches, current ones are finished); change the priority of all chapters at once. A click on a chapter opens it.

**Chapter:** progress; a chart of the last 24 hours, of completed pages by default and of any other status in one click, with the time of day in Kyiv on the time axis; attribute table; priority (`low`, `normal` by default, `high`) with the ability to change it; pages (number, status, occupation). A click on a page opens it.

**Page:** number, status, occupation; the session working on it (session name, harness, version, other available attributes of the session or MCP client); attribute table.
