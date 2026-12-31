/** The page details: number, status and work, the session working on it when busy, and the attributes of the page. The app mounts these routes at "/". */
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../../../db/contract.js";
import { HiveError } from "../../../core/errors.js";
import { isKey } from "../../../core/refs.js";
import type { Actor, Page } from "../../../core/types.js";
import { listPages } from "../../../services/pages.js";
import { getProject, listChapters } from "../../../services/read.js";
import { AttributeTable } from "../../components/attribute-table.js";
import { Layout, NAV_PATHS } from "../../components/layout.js";
import type { View, WebVariables } from "../../contract.js";
import { layoutWords } from "../../i18n/layout.js";
import { pageWords } from "../../i18n/page.js";

const PAGE_PATH = "/projects/:key/:chapter/:number";
const LOGIN_PATH = "/login";

/** A page number is written in digits and starts at 1; anything else cannot name a page. */
const NumberParam = z.string().regex(/^[1-9][0-9]{0,8}$/);

interface PageData {
  projectName: string;
  chapterName: string;
  page: Page;
}

interface PageViewProps extends PageData {
  view: View;
  projectKey: string;
  chapterKey: string;
}

/** Reads the project, its chapter and the page with its attributes. Null: not visible or missing. */
async function loadPage(
  db: Db,
  actor: Actor,
  projectKey: string,
  chapterKey: string,
  number: number,
): Promise<PageData | null> {
  if (!isKey(projectKey) || !isKey(chapterKey)) return null;
  try {
    const project = await getProject(db, actor, projectKey, {});
    const chapters = await listChapters(db, actor, projectKey, {});
    const chapter = chapters.find((item) => item.key === chapterKey);
    if (chapter === undefined) return null;
    const [page] = await listPages(db, actor, {
      ref: { project: projectKey, chapter: chapterKey, ranges: [{ from: number, to: number }] },
      attrs: "*",
      limit: 1,
    });
    if (page === undefined) return null;
    return { projectName: project.name, chapterName: chapter.name, page };
  } catch (error) {
    if (error instanceof HiveError && error.code === "not_found") return null;
    throw error;
  }
}

function NotFoundPage({ view }: { view: View }) {
  const words = pageWords[view.lang];
  return (
    <Layout view={view} title={words.notFound}>
      <p>{words.missing}</p>
    </Layout>
  );
}

function PageView(props: PageViewProps) {
  const { view, projectKey, chapterKey, projectName, chapterName, page } = props;
  const words = pageWords[view.lang];
  const number = String(page.number);
  const chapterHref = `/projects/${projectKey}/${chapterKey}`;
  const session = page.session;

  return (
    <Layout
      view={view}
      title={`${words.page} ${number}`}
      crumbs={[
        { label: layoutWords[view.lang].projects, href: NAV_PATHS.projects },
        { label: projectName, href: `/projects/${projectKey}` },
        { label: chapterName, href: chapterHref },
        { label: number, href: `${chapterHref}/${number}` },
      ]}
    >
      <section>
        <dl>
          <dt>{words.status}</dt>
          <dd>{page.status}</dd>
          <dt>{words.work}</dt>
          <dd>{page.busy ? words.busy : words.free}</dd>
        </dl>
      </section>

      {session !== undefined && (
        <section class="session-block">
          <h2>{words.session}</h2>
          <dl>
            <dt>{words.sessionName}</dt>
            <dd>{session.name}</dd>
            <dt>{words.harness}</dt>
            <dd>{session.harness}</dd>
            <dt>{words.version}</dt>
            <dd>{session.version}</dd>
          </dl>
          <h3>{words.sessionAttributes}</h3>
          <AttributeTable view={view} attrs={session.attrs} />
        </section>
      )}

      <section>
        <h2>{words.attributes}</h2>
        <AttributeTable view={view} attrs={page.attrs ?? {}} />
      </section>
    </Layout>
  );
}

export function pageRoutes() {
  return new Hono<{ Variables: WebVariables }>().get(PAGE_PATH, async (c) => {
    const view = c.get("view");
    if (view.actor === undefined) return c.redirect(LOGIN_PATH, 303);
    const projectKey = c.req.param("key");
    const chapterKey = c.req.param("chapter");
    const number = NumberParam.safeParse(c.req.param("number"));
    const data = number.success
      ? await loadPage(c.get("db"), view.actor, projectKey, chapterKey, Number(number.data))
      : null;
    if (data === null) return c.html(<NotFoundPage view={view} />, 404);
    return c.html(<PageView view={view} projectKey={projectKey} chapterKey={chapterKey} {...data} />);
  });
}
