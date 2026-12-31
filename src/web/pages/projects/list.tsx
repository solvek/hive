/** The project list: the signed-in user's projects, or another user's for an admin. The app mounts these routes at "/". */
import { type Context, Hono } from "hono";
import { z } from "zod";
import { HiveError } from "../../../core/errors.js";
import type { Counts, Priority, ProjectSummary } from "../../../core/types.js";
import { listProjects } from "../../../services/read.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import { ProgressBar, ProgressBlock } from "../../components/progress-block.js";
import type { View, WebVariables } from "../../contract.js";
import { projectsWords } from "../../i18n/projects.js";
import { LOGIN_PATH } from "../shared.js";


const OwnerQuery = z.object({ owner: z.string().min(1).max(255).optional() });
type ListError = "badOwner" | "forbidden";
type AppContext = Context<{ Variables: WebVariables }>;

const PRIORITY_WORD = {
  0: "priorityLow",
  1: "priorityNormal",
  2: "priorityHigh",
} as const satisfies Record<Priority, keyof (typeof projectsWords)["en"]>;

interface ProjectListPageProps {
  view: View;
  projects: ProjectSummary[];
  error?: ListError;
}

/** Counts are read with every project, so they are always there. */
function countsOf(project: ProjectSummary): Counts {
  if (project.counts === undefined) throw new Error(`Counts of "${project.key}" were not read`);
  return project.counts;
}

function ProjectListPage({ view, projects, error }: ProjectListPageProps) {
  const words = projectsWords[view.lang];
  return (
    <Layout view={view} title={words.title}>
      {error !== undefined && (
        <p class="error" role="alert">
          {words[error]}
        </p>
      )}
      {error === undefined && projects.length === 0 && <p>{words.empty}</p>}
      {projects.map((project) => (
        <section>
          <h2>
            <a href={`${NAV_PATHS.projects}/${project.key}`}>{project.name}</a>
          </h2>
          <ProgressBar view={view} counts={countsOf(project)} />
          <p>
            <code>{project.key}</code> · {words.priority}: {words[PRIORITY_WORD[project.priority]]}
            {project.paused && ` · ${words.paused}`}
          </p>
          <ProgressBlock view={view} counts={countsOf(project)} />
        </section>
      ))}
    </Layout>
  );
}

export function projectListRoutes() {
  return new Hono<{ Variables: WebVariables }>().get("/projects", async (c: AppContext) => {
    const view = c.get("view");
    if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);

    const query = OwnerQuery.safeParse({ owner: c.req.query("owner") });
    if (!query.success) {
      return c.html(<ProjectListPage view={view} projects={[]} error="badOwner" />, 400);
    }
    const ownerOption = query.data.owner === undefined ? {} : { ownerId: query.data.owner };

    try {
      const projects = await listProjects(c.get("db"), view.actor, {
        counts: true,
        ...ownerOption,
      });
      return await c.html(<ProjectListPage view={view} projects={projects} />);
    } catch (error) {
      if (error instanceof HiveError && error.code === "forbidden") {
        return c.html(<ProjectListPage view={view} projects={[]} error="forbidden" />, 403);
      }
      throw error;
    }
  });
}
