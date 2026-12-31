/**
 * The batches of the signed-in user's projects, or another user's for an admin: those in work and the
 * latest that ended. The app mounts these routes at "/".
 */
import { type Context, Hono } from "hono";
import type { Child } from "hono/jsx";
import { z } from "zod";
import { HiveError } from "../../../core/errors.js";
import type { Range } from "../../../core/ranges.js";
import type { Priority } from "../../../core/types.js";
import { listBatches, listEndedBatches } from "../../../services/batches.js";
import type { BatchInfo, BatchOverview, EndedBatch, StatusPages } from "../../../services/contract.js";
import { linkify } from "../../components/attribute-table.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import type { View, WebVariables } from "../../contract.js";
import { batchWords } from "../../i18n/batches.js";
import { PAGE_SIZE } from "../projects/chapter.js";
import { LOGIN_PATH } from "../shared.js";
import { fromNow } from "./time.js";

const OwnerQuery = z.object({ owner: z.string().min(1).max(255).optional() });
type BatchError = "badOwner" | "forbidden";
type AppContext = Context<{ Variables: WebVariables }>;
type Words = (typeof batchWords)[keyof typeof batchWords];

const PRIORITY_WORD = {
  0: "priorityLow",
  1: "priorityNormal",
  2: "priorityHigh",
} as const satisfies Record<Priority, keyof (typeof batchWords)["en"]>;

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

/** One status is named; several are listed with their page counts. */
function stageText(statuses: StatusPages): string {
  if (statuses.length === 1) return statuses[0]?.name ?? "";
  return statuses.map((status) => `${status.name}: ${String(status.pages)}`).join(", ");
}

function chapterPath(batch: BatchInfo): string {
  return `${NAV_PATHS.projects}/${batch.project.key}/${batch.chapter.key}`;
}

/** The cells every batch starts with: where it is and which pages. */
function PlaceCells(props: { words: Words; batch: BatchInfo }) {
  const { words, batch } = props;
  const { project, chapter } = batch;
  const total = batch.ranges.reduce((sum, range) => sum + range.to - range.from + 1, 0);
  return (
    <>
      <Cell label={words.place}>
        <a href={`${NAV_PATHS.projects}/${project.key}`}>{project.name}</a>
        <div>
          <a href={chapterPath(batch)}>{chapter.name}</a>
        </div>
        {project.paused && <div class="muted">{words.paused}</div>}
      </Cell>
      <Cell label={words.pages} class="wrap">
        {batch.ranges.map((range, index) => (
          <>
            {index > 0 && ", "}
            <RangeLink chapterPath={chapterPath(batch)} range={range} />
          </>
        ))}
        <div class="muted">{String(total)}</div>
      </Cell>
    </>
  );
}

function SessionCells(props: { words: Words; batch: BatchInfo }) {
  const { words, batch } = props;
  const { session } = batch;
  const agent = [session.harness, session.version].filter((part) => part !== "" && part !== "unknown").join(" ");
  return (
    <>
      <Cell label={words.priority}>{words[PRIORITY_WORD[batch.chapter.priority]]}</Cell>
      <Cell label={words.session} class="wrap session">
        <strong>{session.name}</strong>
        <div class="muted">{[agent, `#${String(batch.number)}`].filter((part) => part !== "").join(" · ")}</div>
        {Object.entries(session.attrs).map(([name, value]) => (
          <div class="muted">
            {name}: {linkify(value)}
          </div>
        ))}
        {batch.claimedBy !== undefined && <div class="muted">{`${words.takenBy}: ${batch.claimedBy}`}</div>}
      </Cell>
    </>
  );
}

/** Labelled times, each from now, with the exact one on hover. */
function Times(props: { view: View; now: Date; times: [string, Date][] }) {
  return (
    <>
      {props.times.map(([label, date]) => (
        <div>
          <span class="muted">{label}: </span>
          <time datetime={date.toISOString()} title={date.toISOString()}>
            {fromNow(props.view.lang, date, props.now)}
          </time>
        </div>
      ))}
    </>
  );
}

function ActiveRow(props: { view: View; batch: BatchOverview; now: Date }) {
  const { view, batch, now } = props;
  const words = batchWords[view.lang];
  return (
    <tr>
      <PlaceCells words={words} batch={batch} />
      <Cell label={words.stage}>{stageText(batch.statuses)}</Cell>
      <SessionCells words={words} batch={batch} />
      <Cell label={words.time}>
        <Times
          view={view}
          now={now}
          times={[
            [words.taken, batch.claimedAt],
            [words.signal, batch.keptAt],
            [words.expires, batch.expiresAt],
          ]}
        />
      </Cell>
    </tr>
  );
}

function EndedRow(props: { view: View; batch: EndedBatch; now: Date }) {
  const { view, batch, now } = props;
  const words = batchWords[view.lang];
  const after = stageText(batch.after);
  const before = batch.before === undefined ? after : stageText(batch.before);
  const reason = batch.outcome === "expired" ? words.noSignal : batch.reason;
  return (
    <tr>
      <PlaceCells words={words} batch={batch} />
      <Cell label={words.stage}>
        {before === after ? after : `${before} → ${after}`}
        {batch.before !== undefined && before === after && <div class="muted">{words.unchanged}</div>}
      </Cell>
      <SessionCells words={words} batch={batch} />
      <Cell label={words.result} class={`wrap outcome-${batch.outcome}`}>
        <strong>{words[batch.outcome]}</strong>
        {reason !== undefined && <div>{reason}</div>}
      </Cell>
      <Cell label={words.time}>
        <Times
          view={view}
          now={now}
          times={[
            [words.taken, batch.claimedAt],
            [words.signal, batch.keptAt],
            [words.ended, batch.endedAt],
          ]}
        />
      </Cell>
    </tr>
  );
}

function BatchTable(props: { columns: string[]; children: Child }) {
  return (
    <table class="batches">
      <thead>
        <tr>
          {props.columns.map((column) => (
            <th scope="col">{column}</th>
          ))}
        </tr>
      </thead>
      <tbody>{props.children}</tbody>
    </table>
  );
}

interface BatchPageProps {
  view: View;
  active?: BatchOverview[];
  ended?: EndedBatch[];
  error?: BatchError;
}

function BatchPage({ view, active = [], ended = [], error }: BatchPageProps) {
  const words = batchWords[view.lang];
  const now = new Date();
  if (error !== undefined) {
    return (
      <Layout view={view} title={words.title}>
        <p class="error" role="alert">
          {words[error]}
        </p>
      </Layout>
    );
  }
  const start = [words.place, words.pages, words.stage, words.priority, words.session];
  return (
    <Layout view={view} title={words.title}>
      <section>
        <h2>{words.active}</h2>
        {active.length === 0 ? (
          <p>{words.noActive}</p>
        ) : (
          <BatchTable columns={[...start, words.time]}>
            {active.map((batch) => (
              <ActiveRow view={view} batch={batch} now={now} />
            ))}
          </BatchTable>
        )}
      </section>
      <section>
        <h2>{words.recent}</h2>
        <p class="muted">{words.kept}</p>
        {ended.length === 0 ? (
          <p>{words.noRecent}</p>
        ) : (
          <BatchTable columns={[...start, words.result, words.time]}>
            {ended.map((batch) => (
              <EndedRow view={view} batch={batch} now={now} />
            ))}
          </BatchTable>
        )}
      </section>
    </Layout>
  );
}

export function batchRoutes() {
  return (
    new Hono<{ Variables: WebVariables }>()
      // The address the page had first.
      .get("/work", (c) => c.redirect(NAV_PATHS.batches, 303))
      .get(NAV_PATHS.batches, async (c: AppContext) => {
        const view = c.get("view");
        if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);

        const query = OwnerQuery.safeParse({ owner: c.req.query("owner") });
        if (!query.success) return c.html(<BatchPage view={view} error="badOwner" />, 400);
        const ownerOption = query.data.owner === undefined ? {} : { ownerId: query.data.owner };

        try {
          const active = await listBatches(c.get("db"), view.actor, ownerOption);
          const ended = await listEndedBatches(c.get("db"), view.actor, ownerOption);
          return await c.html(<BatchPage view={view} active={active} ended={ended} />);
        } catch (error) {
          if (error instanceof HiveError && error.code === "forbidden") {
            return c.html(<BatchPage view={view} error="forbidden" />, 403);
          }
          throw error;
        }
      })
  );
}
