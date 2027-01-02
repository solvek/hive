/** The project page: progress, its last day, attributes and chapters, with delete, pause and priority of all chapters. The app mounts these routes at "/". */
import { type Context, Hono } from "hono";
import { z } from "zod";
import type { Auth } from "../../../auth/config.js";
import { HiveError } from "../../../core/errors.js";
import { isKey } from "../../../core/refs.js";
import type { Actor, ChapterSummary, Counts, ProjectSummary, Trend } from "../../../core/types.js";
import type { ReadOptions } from "../../../services/contract.js";
import { getProject, listChapters } from "../../../services/read.js";
import { deleteProject, setPaused, setPriority } from "../../../services/manage.js";
import { getTrend } from "../../../services/trend.js";
import { AttributeTable } from "../../components/attribute-table.js";
import { ConfirmButton } from "../../components/confirm-button.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import { ProgressBar, ProgressBlock } from "../../components/progress-block.js";
import { TrendChart } from "../../components/trend-chart.js";
import type { View, WebVariables } from "../../contract.js";
import { layoutWords } from "../../i18n/layout.js";
import { projectWords } from "../../i18n/project.js";
import { PRIORITIES, PRIORITY_BY_VALUE } from "../priority.js";
import { LOGIN_PATH, sameOriginGuard } from "../shared.js";
import { NotFoundPage } from "../error.js";


type AppContext = Context<{ Variables: WebVariables }>;
type PriorityError = "badPriority";

const KeyParam = z.string().refine(isKey, "a key is 1 to 6 lowercase letters or digits");
const PriorityForm = z.object({
  priority: z.enum(["0", "1", "2"]).transform((value) => PRIORITY_BY_VALUE[value]),
});

/** The project key of the URL. A malformed key cannot name a project, so it is "not_found" too. */
function keyOf(c: AppContext): string {
  const parsed = KeyParam.safeParse(c.req.param("key"));
  if (!parsed.success) throw new HiveError("not_found", "Not a project key");
  return parsed.data;
}

/** Counts are read with every project and chapter below, so they are always there. */
function countsOf(counts: Counts | undefined): Counts {
  if (counts === undefined) throw new Error("Counts were not read");
  return counts;
}

interface ProjectPageProps {
  view: View;
  project: ProjectSummary;
  chapters: ChapterSummary[];
  trend: Trend;
  error?: PriorityError | undefined;
  saved?: boolean; // the priority was just changed
}

function ProjectPage({ view, project, chapters, trend, error, saved }: ProjectPageProps) {
  const words = projectWords[view.lang];
  const base = NAV_PATHS.projects;
  const path = `${base}/${project.key}`;
  return (
    <Layout
      view={view}
      title={project.name}
      crumbs={[
        { label: layoutWords[view.lang].projects, href: base },
        { label: project.name, href: path },
      ]}
    >
      <ProgressBar view={view} counts={countsOf(project.counts)} />
      <div class="actions">
        <form method="post" action={`${path}/pause`}>
          <button type="submit">{project.paused ? words.resume : words.pause}</button>
        </form>
        <form method="post" action={`${path}/priority`}>
          <label>
            {words.priorityAll}{" "}
            <select name="priority" data-submit={String(project.priority)}>
              {PRIORITIES.map((value) => (
                <option value={String(value)} selected={value === project.priority}>
                  {value === 0
                    ? words.priorityLow
                    : value === 1
                      ? words.priorityNormal
                      : words.priorityHigh}
                </option>
              ))}
            </select>
          </label>
          <noscript>
            <button type="submit">{words.setPriority}</button>
          </noscript>
        </form>
        <ConfirmButton
          view={view}
          action={`${path}/delete`}
          label={words.delete}
          question={words.deleteQuestion}
        />
      </div>
      {saved && <p role="status">{words.saved}</p>}
      {error !== undefined && (
        <p class="error" role="alert">
          {words[error]}
        </p>
      )}
      {project.paused && <p role="status">{words.paused}</p>}
      <ProgressBlock view={view} counts={countsOf(project.counts)} />
      <TrendChart view={view} trend={trend} />

      <section>
        <h2>{words.attributes}</h2>
        <AttributeTable view={view} attrs={project.attrs ?? {}} />
      </section>

      <section>
        <h2>{words.chapters}</h2>
        {chapters.length === 0 && <p>{words.noChapters}</p>}
        {chapters.map((chapter) => (
          <section>
            <h3>
              <a href={`${path}/${chapter.key}`}>{chapter.name}</a>
            </h3>
            <ProgressBar view={view} counts={countsOf(chapter.counts)} />
            <ProgressBlock view={view} counts={countsOf(chapter.counts)} />
            <AttributeTable view={view} attrs={chapter.attrs ?? {}} />
          </section>
        ))}
      </section>
    </Layout>
  );
}

/** Signed-in visitors only. A project the actor may not see, or a malformed key, answers 404. */
function route(handler: (c: AppContext, actor: Actor) => Promise<Response>) {
  return async (c: AppContext): Promise<Response> => {
    const view = c.get("view");
    if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);
    try {
      return await handler(c, view.actor);
    } catch (error) {
      if (error instanceof HiveError && error.code === "not_found") {
        return c.html(<NotFoundPage view={view} title={projectWords[view.lang].notFoundTitle} text={projectWords[view.lang].notFound} />, 404);
      }
      throw error;
    }
  };
}

/** The page with its data read again, so a rejected form shows the current state. */
async function renderPage(
  c: AppContext,
  actor: Actor,
  status: 200 | 400,
  error?: PriorityError,
) {
  const key = keyOf(c);
  const db = c.get("db");
  const options: ReadOptions = { counts: true, attrs: "*" };
  const project = await getProject(db, actor, key, options);
  const chapters = await listChapters(db, actor, key, options);
  const trend = await getTrend(db, actor, key);
  const view = c.get("view");
  return c.html(
    <ProjectPage
      view={view}
      project={project}
      chapters={chapters}
      trend={trend}
      error={error}
      saved={c.req.method === "GET" && c.req.query("saved") === "1"}
    />,
    status,
  );
}

export function projectRoutes(auth: Auth) {
  // Given to each POST route: mounted at "/", a `use` would also guard /mcp and /api/auth.
  const sameOrigin = sameOriginGuard(auth);

  return new Hono<{ Variables: WebVariables }>()
    .get("/projects/:key", route((c, actor) => renderPage(c, actor, 200)))
    .post(
      "/projects/:key/delete",
      sameOrigin,
      route(async (c, actor) => {
        await deleteProject(c.get("db"), actor, keyOf(c));
        return c.redirect(NAV_PATHS.projects, 303);
      }),
    )
    .post(
      "/projects/:key/pause",
      sameOrigin,
      route(async (c, actor) => {
        const key = keyOf(c);
        const db = c.get("db");
        const project = await getProject(db, actor, key, {});
        await setPaused(db, actor, key, !project.paused);
        return c.redirect(`${NAV_PATHS.projects}/${key}`, 303);
      }),
    )
    .post(
      "/projects/:key/priority",
      sameOrigin,
      route(async (c, actor) => {
        const key = keyOf(c);
        const form = PriorityForm.safeParse(await c.req.parseBody());
        if (!form.success) return renderPage(c, actor, 400, "badPriority");
        await setPriority(c.get("db"), actor, key, form.data.priority);
        return c.redirect(`${NAV_PATHS.projects}/${key}?saved=1`, 303);
      }),
    );
}
