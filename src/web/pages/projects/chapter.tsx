/** The chapter page: progress, its last day, attributes, priority with its form, and the pages 200 at a time. The app mounts these routes at "/". */
import { Hono } from "hono";
import { z } from "zod";
import type { Auth } from "../../../auth/config.js";
import type { Db } from "../../../db/contract.js";
import { HiveError } from "../../../core/errors.js";
import { isKey } from "../../../core/refs.js";
import type { Actor, Attrs, Counts, Page, Priority, Trend } from "../../../core/types.js";
import { setPriority } from "../../../services/manage.js";
import { listPages } from "../../../services/pages.js";
import { getProject, listChapters } from "../../../services/read.js";
import { getTrend } from "../../../services/trend.js";
import { AttributeTable } from "../../components/attribute-table.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import { ProgressBar, ProgressBlock } from "../../components/progress-block.js";
import { TrendChart } from "../../components/trend-chart.js";
import type { View, WebVariables } from "../../contract.js";
import { chapterWords } from "../../i18n/chapter.js";
import { layoutWords } from "../../i18n/layout.js";
import { PRIORITIES, PRIORITY_BY_VALUE } from "../priority.js";
import { LOGIN_PATH, sameOriginGuard } from "../shared.js";
import { NotFoundPage } from "../error.js";

export const PAGE_SIZE = 200;
const CHAPTER_PATH = "/projects/:key/:chapter";
const PRIORITY_PATH = "/projects/:key/:chapter/priority";

/** A missing or non-numeric offset reads as the first page. */
const OffsetQuery = z.coerce.number().int().min(0).catch(0);

const PriorityForm = z.object({
  priority: z
    .union([z.literal("0"), z.literal("1"), z.literal("2")])
    .transform((text): Priority => PRIORITY_BY_VALUE[text]),
});

const PRIORITY_WORDS = {
  0: "priorityLow",
  1: "priorityNormal",
  2: "priorityHigh",
} as const satisfies Record<Priority, keyof (typeof chapterWords)["en"]>;

type PriorityError = "badPriority";

interface ChapterData {
  projectName: string;
  name: string;
  priority: Priority;
  attrs: Attrs;
  counts: Counts;
  trend: Trend;
  pages: Page[];
  offset: number;
}

interface ChapterPageProps extends ChapterData {
  view: View;
  projectKey: string;
  chapterKey: string;
  error?: PriorityError;
  saved?: boolean; // the priority was just changed
}

function chapterPath(projectKey: string, chapterKey: string): string {
  return `/projects/${projectKey}/${chapterKey}`;
}

/** Reads the project, its chapter with counts and attributes, and one window of pages. Null: not visible or missing. */
async function loadChapter(
  db: Db,
  actor: Actor,
  projectKey: string,
  chapterKey: string,
  offset: number,
): Promise<ChapterData | null> {
  if (!isKey(projectKey) || !isKey(chapterKey)) return null;
  try {
    const project = await getProject(db, actor, projectKey, {});
    const [chapter] = await listChapters(db, actor, projectKey, { chapter: chapterKey, counts: true, attrs: "*" });
    if (chapter === undefined) return null;
    if (chapter.counts === undefined) throw new Error("Counts were asked for but missing");
    const pages = await listPages(db, actor, {
      ref: { project: projectKey, chapter: chapterKey },
      limit: PAGE_SIZE,
      offset,
    });
    return {
      projectName: project.name,
      name: chapter.name,
      priority: chapter.priority,
      attrs: chapter.attrs ?? {},
      counts: chapter.counts,
      trend: await getTrend(db, actor, projectKey, { chapter: chapterKey }),
      pages,
      offset,
    };
  } catch (error) {
    if (error instanceof HiveError && error.code === "not_found") return null;
    throw error;
  }
}

function ChapterPage(props: ChapterPageProps) {
  const { view, projectKey, chapterKey, projectName, name, priority, attrs, counts, trend, pages } = props;
  const { offset, error, saved } = props;
  const words = chapterWords[view.lang];
  const path = chapterPath(projectKey, chapterKey);
  const total = counts.total;
  const shown = words.shown
    .replace("{from}", String(offset + 1))
    .replace("{to}", String(offset + pages.length))
    .replace("{total}", String(total));

  return (
    <Layout
      view={view}
      title={name}
      crumbs={[
        { label: layoutWords[view.lang].projects, href: NAV_PATHS.projects },
        { label: projectName, href: `/projects/${projectKey}` },
        { label: name, href: path },
      ]}
    >
      <ProgressBar view={view} counts={counts} />
      <div class="actions">
        <form method="post" action={`${path}/priority`}>
          <label>
            {words.priority}{" "}
            <select name="priority" data-submit={String(priority)}>
              {PRIORITIES.map((value) => (
                <option value={String(value)} selected={value === priority}>
                  {words[PRIORITY_WORDS[value]]}
                </option>
              ))}
            </select>
          </label>
          <noscript>
            <button type="submit">{words.savePriority}</button>
          </noscript>
        </form>
      </div>
      {saved && <p role="status">{words.saved}</p>}
      {error !== undefined && (
        <p class="error" role="alert">
          {words[error]}
        </p>
      )}
      <ProgressBlock view={view} counts={counts} />
      <TrendChart view={view} trend={trend} />

      <section>
        <h2>{words.attributes}</h2>
        <AttributeTable view={view} attrs={attrs} />
      </section>

      <section>
        <h2>{words.pages}</h2>
        {pages.length === 0 ? (
          <p>{words.noPages}</p>
        ) : (
          <>
            <p>{shown}</p>
            <table>
              <thead>
                <tr>
                  <th scope="col">{words.page}</th>
                  <th scope="col">{words.status}</th>
                  <th scope="col">{words.work}</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((page) => (
                  <tr class={page.busy ? "busy" : undefined} id={`p${String(page.number)}`}>
                    <td>
                      <a href={`${path}/${String(page.number)}`}>{String(page.number)}</a>
                    </td>
                    <td>{page.status}</td>
                    <td>{page.busy ? words.busy : words.free}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <p class="pager">
          {offset > 0 && (
            <a href={`${path}?offset=${String(Math.max(0, offset - PAGE_SIZE))}`}>{words.previous}</a>
          )}{" "}
          {offset + PAGE_SIZE < total && (
            <a href={`${path}?offset=${String(offset + PAGE_SIZE)}`}>{words.next}</a>
          )}
        </p>
      </section>
    </Layout>
  );
}

function isKnownKeys(projectKey: string, chapterKey: string): boolean {
  return isKey(projectKey) && isKey(chapterKey);
}

export function chapterRoutes(auth: Auth) {
  // Given to each POST route: mounted at "/", a `use` would also guard /mcp and /api/auth.
  const sameOrigin = sameOriginGuard(auth);

  return new Hono<{ Variables: WebVariables }>()
    .get(CHAPTER_PATH, async (c) => {
      const view = c.get("view");
      if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);
      const projectKey = c.req.param("key");
      const chapterKey = c.req.param("chapter");
      const offset = OffsetQuery.parse(c.req.query("offset"));
      const data = await loadChapter(c.get("db"), view.actor, projectKey, chapterKey, offset);
      if (data === null) return c.html(<NotFoundPage view={view} title={chapterWords[view.lang].notFound} text={chapterWords[view.lang].missing} />, 404);
      const saved = c.req.query("saved") === "1";
      return c.html(
        <ChapterPage view={view} projectKey={projectKey} chapterKey={chapterKey} saved={saved} {...data} />,
      );
    })
    .post(PRIORITY_PATH, sameOrigin, async (c) => {
      const view = c.get("view");
      if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);
      const db = c.get("db");
      const projectKey = c.req.param("key");
      const chapterKey = c.req.param("chapter");
      if (!isKnownKeys(projectKey, chapterKey)) return c.html(<NotFoundPage view={view} title={chapterWords[view.lang].notFound} text={chapterWords[view.lang].missing} />, 404);

      const form = PriorityForm.safeParse(await c.req.parseBody());
      if (!form.success) {
        const data = await loadChapter(db, view.actor, projectKey, chapterKey, 0);
        if (data === null) return c.html(<NotFoundPage view={view} title={chapterWords[view.lang].notFound} text={chapterWords[view.lang].missing} />, 404);
        return c.html(
          <ChapterPage
            view={view}
            projectKey={projectKey}
            chapterKey={chapterKey}
            {...data}
            error="badPriority"
          />,
          400,
        );
      }
      try {
        await setPriority(db, view.actor, projectKey, form.data.priority, chapterKey);
      } catch (error) {
        if (error instanceof HiveError && error.code === "not_found") {
          return c.html(<NotFoundPage view={view} title={chapterWords[view.lang].notFound} text={chapterWords[view.lang].missing} />, 404);
        }
        throw error;
      }
      return c.redirect(`${chapterPath(projectKey, chapterKey)}?saved=1`, 303);
    });
}
