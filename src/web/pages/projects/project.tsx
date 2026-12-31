/** The project page: progress, attributes and chapters, with delete, pause and priority of all chapters. The app mounts these routes at "/". */
import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import { z } from "zod";
import type { Auth } from "../../../auth/config.js";
import { HiveError } from "../../../core/errors.js";
import { isKey } from "../../../core/refs.js";
import type { Actor, ChapterSummary, Counts, Priority, ProjectSummary } from "../../../core/types.js";
import type { ReadOptions } from "../../../services/contract.js";
import { getProject, listChapters } from "../../../services/read.js";
import { deleteProject, setPaused, setPriority } from "../../../services/manage.js";
import { AttributeTable } from "../../components/attribute-table.js";
import { ConfirmButton } from "../../components/confirm-button.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import { ProgressBlock } from "../../components/progress-block.js";
import type { View, WebVariables } from "../../contract.js";
import { layoutWords } from "../../i18n/layout.js";
import { projectWords } from "../../i18n/project.js";

const LOGIN_PATH = "/login";
const PRIORITIES: readonly Priority[] = [0, 1, 2];

type AppContext = Context<{ Variables: WebVariables }>;
type PriorityError = "badPriority";

const KeyParam = z.string().refine(isKey, "a key is 1 to 6 lowercase letters or digits");
const PRIORITY_BY_VALUE = { "0": 0, "1": 1, "2": 2 } as const;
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

function NotFoundPage({ view }: { view: View }) {
  const words = projectWords[view.lang];
  return (
    <Layout view={view} title={words.notFoundTitle}>
      <p>{words.notFound}</p>
    </Layout>
  );
}

interface ProjectPageProps {
  view: View;
  project: ProjectSummary;
  chapters: ChapterSummary[];
  error?: PriorityError | undefined;
}

function ProjectPage({ view, project, chapters, error }: ProjectPageProps) {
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
      {project.paused && <p role="status">{words.paused}</p>}
      <ProgressBlock view={view} counts={countsOf(project.counts)} />

      <section>
        <h2>{words.attributes}</h2>
        <AttributeTable view={view} attrs={project.attrs ?? {}} />
      </section>

      <section>
        <form method="post" action={`${path}/pause`}>
          <button type="submit">{project.paused ? words.resume : words.pause}</button>
        </form>
        {error !== undefined && (
          <p class="error" role="alert">
            {words[error]}
          </p>
        )}
        <form method="post" action={`${path}/priority`}>
          <label>
            {words.priority}{" "}
            <select name="priority">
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
          </label>{" "}
          <button type="submit">{words.setPriority}</button>
        </form>
        <ConfirmButton
          view={view}
          action={`${path}/delete`}
          label={words.delete}
          question={words.deleteQuestion}
        />
      </section>

      <section>
        <h2>{words.chapters}</h2>
        {chapters.length === 0 && <p>{words.noChapters}</p>}
        {chapters.map((chapter) => (
          <section>
            <h3>
              <a href={`${path}/${chapter.key}`}>{chapter.name}</a>
            </h3>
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
        return c.html(<NotFoundPage view={view} />, 404);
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
  const view = c.get("view");
  return c.html(
    <ProjectPage view={view} project={project} chapters={chapters} error={error} />,
    status,
  );
}

export function projectRoutes(auth: Auth) {
  // Given to each POST route: mounted at "/", a `use` would also guard /mcp and /api/auth.
  const sameOrigin = csrf({ origin: new URL(auth.options.baseURL).origin });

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
        return c.redirect(`${NAV_PATHS.projects}/${key}`, 303);
      }),
    );
}
