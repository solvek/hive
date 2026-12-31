/** The batches in work in the signed-in user's projects, or another user's for an admin. The app mounts these routes at "/". */
import { type Context, Hono } from "hono";
import type { Child } from "hono/jsx";
import { z } from "zod";
import { HiveError } from "../../../core/errors.js";
import type { Range } from "../../../core/ranges.js";
import type { Priority } from "../../../core/types.js";
import { listBatches } from "../../../services/batches.js";
import type { BatchOverview } from "../../../services/contract.js";
import { linkify } from "../../components/attribute-table.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import type { View, WebVariables } from "../../contract.js";
import { workWords } from "../../i18n/work.js";
import { PAGE_SIZE } from "../projects/chapter.js";
import { LOGIN_PATH } from "../shared.js";
import { fromNow } from "./time.js";

const OwnerQuery = z.object({ owner: z.string().min(1).max(255).optional() });
type WorkError = "badOwner" | "forbidden";
type AppContext = Context<{ Variables: WebVariables }>;

const PRIORITY_WORD = {
  0: "priorityLow",
  1: "priorityNormal",
  2: "priorityHigh",
} as const satisfies Record<Priority, keyof (typeof workWords)["en"]>;

/** One page links to its details; a range to the chapter's table at its first page. */
function RangeLink(props: { chapterPath: string; range: Range }) {
  const { chapterPath, range } = props;
  const { from, to } = range;
  if (from === to) return <a href={`${chapterPath}/${String(from)}`}>{String(from)}</a>;
  const offset = Math.floor((from - 1) / PAGE_SIZE) * PAGE_SIZE;
  const query = offset === 0 ? "" : `?offset=${String(offset)}`;
  return <a href={`${chapterPath}${query}#p${String(from)}`}>{`${String(from)}-${String(to)}`}</a>;
}

/** A cell that keeps its label when the table turns into cards. */
function Cell(props: { label: string; class?: string; children: Child }) {
  return (
    <td data-label={props.label} class={props.class}>
      <div>{props.children}</div>
    </td>
  );
}

function BatchRow(props: { view: View; batch: BatchOverview; now: Date }) {
  const { view, batch, now } = props;
  const words = workWords[view.lang];
  const { project, chapter, session } = batch;
  const projectPath = `${NAV_PATHS.projects}/${project.key}`;
  const chapterPath = `${projectPath}/${chapter.key}`;
  const several = batch.statuses.length > 1;
  const total = batch.statuses.reduce((sum, status) => sum + status.pages, 0);
  const agent = [session.harness, session.version].filter((part) => part !== "" && part !== "unknown").join(" ");
  const time = (date: Date) => (
    <time datetime={date.toISOString()} title={date.toISOString()}>
      {fromNow(view.lang, date, now)}
    </time>
  );

  return (
    <tr>
      <Cell label={words.project}>
        <a href={projectPath}>{project.name}</a>
        {project.paused && <div class="muted">{words.paused}</div>}
      </Cell>
      <Cell label={words.chapter}>
        <a href={chapterPath}>{chapter.name}</a>
      </Cell>
      <Cell label={words.pages}>
        {batch.ranges.map((range, index) => (
          <>
            {index > 0 && ", "}
            <RangeLink chapterPath={chapterPath} range={range} />
          </>
        ))}
        <div class="muted">{String(total)}</div>
      </Cell>
      <Cell label={words.stage}>
        {batch.statuses.map((status) => (
          <div>{several ? `${status.name}: ${String(status.pages)}` : status.name}</div>
        ))}
      </Cell>
      <Cell label={words.priority}>{words[PRIORITY_WORD[chapter.priority]]}</Cell>
      <Cell label={words.session} class="session">
        <strong>{session.name}</strong>
        <div class="muted">{[agent, `#${String(batch.number)}`].filter((part) => part !== "").join(" · ")}</div>
        {Object.entries(session.attrs).map(([name, value]) => (
          <div class="muted">
            {name}: {linkify(value)}
          </div>
        ))}
        {batch.claimedBy !== undefined && <div class="muted">{`${words.takenBy}: ${batch.claimedBy}`}</div>}
      </Cell>
      <Cell label={words.taken}>{time(batch.claimedAt)}</Cell>
      <Cell label={words.signal}>{time(batch.keptAt)}</Cell>
      <Cell label={words.expires}>{time(batch.expiresAt)}</Cell>
    </tr>
  );
}

function WorkPage(props: { view: View; batches: BatchOverview[]; error?: WorkError }) {
  const { view, batches, error } = props;
  const words = workWords[view.lang];
  const now = new Date();
  const columns = [
    words.project,
    words.chapter,
    words.pages,
    words.stage,
    words.priority,
    words.session,
    words.taken,
    words.signal,
    words.expires,
  ];
  return (
    <Layout view={view} title={words.title}>
      {error !== undefined && (
        <p class="error" role="alert">
          {words[error]}
        </p>
      )}
      {error === undefined && batches.length === 0 && <p>{words.empty}</p>}
      {batches.length > 0 && (
        <table class="batches">
          <thead>
            <tr>
              {columns.map((column) => (
                <th scope="col">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {batches.map((batch) => (
              <BatchRow view={view} batch={batch} now={now} />
            ))}
          </tbody>
        </table>
      )}
    </Layout>
  );
}

export function workRoutes() {
  return new Hono<{ Variables: WebVariables }>().get(NAV_PATHS.work, async (c: AppContext) => {
    const view = c.get("view");
    if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);

    const query = OwnerQuery.safeParse({ owner: c.req.query("owner") });
    if (!query.success) return c.html(<WorkPage view={view} batches={[]} error="badOwner" />, 400);
    const ownerOption = query.data.owner === undefined ? {} : { ownerId: query.data.owner };

    try {
      const batches = await listBatches(c.get("db"), view.actor, ownerOption);
      return await c.html(<WorkPage view={view} batches={batches} />);
    } catch (error) {
      if (error instanceof HiveError && error.code === "forbidden") {
        return c.html(<WorkPage view={view} batches={[]} error="forbidden" />, 403);
      }
      throw error;
    }
  });
}
