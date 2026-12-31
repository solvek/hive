/** Creating a project with its statuses, chapters and pages, and changing an existing one of the actor's. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { isKey } from "../core/refs.js";
import type { Actor, Priority } from "../core/types.js";
import type { Db } from "../db/contract.js";
import { findProject, type ProjectAccess } from "./access.js";
import type { DefineProject, ProjectDefinition } from "./contract.js";

const PrioritySchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
const KeySchema = z.string().refine(isKey, "a key is 1 to 6 lowercase letters or digits");
const NameSchema = z.string().trim().min(1);
const StatusesSchema = z
  .array(NameSchema)
  .min(1)
  .max(20)
  .refine((list) => new Set(list).size === list.length, "statuses must be unique");

const ChapterSchema = z.object({
  key: KeySchema,
  name: NameSchema.optional(),
  pages: z.number().int().min(1).max(100000).optional(),
  priority: PrioritySchema.optional(),
});

/** Shape of any definition. Whether name, statuses and pages are required depends on the project being new. */
const DefinitionSchema = z
  .object({
    project: KeySchema,
    name: NameSchema.optional(),
    statuses: StatusesSchema.optional(),
    paused: z.boolean().optional(),
    priority: PrioritySchema.optional(),
    chapters: z.array(ChapterSchema).default([]),
  })
  .refine(
    (data) => new Set(data.chapters.map((chapter) => chapter.key)).size === data.chapters.length,
    "chapter keys must be unique",
  );

type Definition = z.infer<typeof DefinitionSchema>;

interface NewChapter {
  key: string;
  name: string | undefined;
  pages: number;
  priority: Priority | undefined;
}

interface NewProject {
  project: string;
  name: string;
  statuses: string[];
  paused: boolean | undefined;
  priority: Priority | undefined;
  chapters: NewChapter[];
}

function invalid(message: string): HiveError {
  return new HiveError("invalid", message);
}

function parseDefinition(input: ProjectDefinition): Definition {
  const result = DefinitionSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue === undefined ? "" : issue.path.map(String).join(".");
    throw invalid(`${where}: ${issue?.message ?? "invalid project"}`);
  }
  return result.data;
}

/** A new chapter needs its pages. */
function requireNewChapter(chapter: Definition["chapters"][number]): NewChapter {
  if (chapter.pages === undefined) {
    throw invalid(`chapters.${chapter.key}.pages: required when the chapter is new`);
  }
  return { key: chapter.key, name: chapter.name, pages: chapter.pages, priority: chapter.priority };
}

/** A new project needs a name, statuses, and pages for every chapter. */
function requireNew(data: Definition): NewProject {
  if (data.name === undefined) throw invalid("name: required when the project is new");
  if (data.statuses === undefined) throw invalid("statuses: required when the project is new");
  return {
    project: data.project,
    name: data.name,
    statuses: data.statuses,
    paused: data.paused,
    priority: data.priority,
    chapters: data.chapters.map(requireNewChapter),
  };
}

async function insertChapter(
  tx: Db,
  projectId: number,
  chapter: { key: string; name: string; priority: Priority; pages: number },
): Promise<void> {
  const inserted = await tx.query<{ id: number }>(
    "insert into chapters (project_id, key, name, priority, page_count) values ($1, $2, $3, $4, $5) returning id",
    [projectId, chapter.key, chapter.name, chapter.priority, chapter.pages],
  );
  const chapterId = inserted[0]?.id;
  if (chapterId === undefined) throw new Error("insert into chapters returned no row");
  await tx.query(
    "insert into pages (chapter_id, number) select $1, g from generate_series(1, $2) g",
    [chapterId, chapter.pages],
  );
}

async function createProject(tx: Db, actor: Actor, data: NewProject): Promise<void> {
  const created = await tx.query<{ id: number }>(
    "insert into projects (owner_id, key, name, paused) values ($1, $2, $3, $4) returning id",
    [actor.userId, data.project, data.name, data.paused ?? false],
  );
  const projectId = created[0]?.id;
  if (projectId === undefined) throw new Error("insert into projects returned no row");

  await tx.query(
    "insert into statuses (project_id, position, name) select $1, n - 1, s from unnest($2::text[]) with ordinality as u(s, n)",
    [projectId, data.statuses],
  );

  for (const chapter of data.chapters) {
    await insertChapter(tx, projectId, {
      key: chapter.key,
      name: chapter.name ?? chapter.key,
      priority: chapter.priority ?? data.priority ?? 1,
      pages: chapter.pages,
    });
  }
}

/** Statuses and page counts are fixed once pages exist; equal values are accepted. */
async function changeProject(tx: Db, access: ProjectAccess, data: Definition): Promise<void> {
  const statuses = await tx.query<{ name: string }>(
    "select name from statuses where project_id = $1 order by position",
    [access.id],
  );
  if (data.statuses !== undefined && !sameList(statuses.map((row) => row.name), data.statuses)) {
    throw invalid("statuses: cannot change once the project exists");
  }

  const chapters = await tx.query<{ id: number; key: string; page_count: number }>(
    "select id, key, page_count from chapters where project_id = $1",
    [access.id],
  );
  const known = new Map(chapters.map((row) => [row.key, row]));
  const added: NewChapter[] = [];
  for (const chapter of data.chapters) {
    const stored = known.get(chapter.key);
    if (stored === undefined) {
      added.push(requireNewChapter(chapter));
    } else if (chapter.pages !== undefined && chapter.pages !== stored.page_count) {
      throw invalid(`chapters.${chapter.key}.pages: the page count cannot change`);
    }
  }

  if (data.name !== undefined) {
    await tx.query("update projects set name = $2 where id = $1", [access.id, data.name]);
  }
  if (data.paused !== undefined) {
    await tx.query("update projects set paused = $2 where id = $1", [access.id, data.paused]);
  }
  if (data.priority !== undefined) {
    await tx.query("update chapters set priority = $2 where project_id = $1", [
      access.id,
      data.priority,
    ]);
  }

  for (const chapter of added) {
    await insertChapter(tx, access.id, {
      key: chapter.key,
      name: chapter.name ?? chapter.key,
      priority: chapter.priority ?? data.priority ?? 1,
      pages: chapter.pages,
    });
  }
  for (const chapter of data.chapters) {
    const stored = known.get(chapter.key);
    if (stored === undefined) continue;
    if (chapter.name !== undefined) {
      await tx.query("update chapters set name = $2 where id = $1", [stored.id, chapter.name]);
    }
    if (chapter.priority !== undefined) {
      await tx.query("update chapters set priority = $2 where id = $1", [
        stored.id,
        chapter.priority,
      ]);
    }
  }
}

function sameList(stored: string[], wanted: string[]): boolean {
  return stored.length === wanted.length && stored.every((name, i) => name === wanted[i]);
}

export const defineProject: DefineProject = async (db, actor, input) => {
  const data = parseDefinition(input);
  await db.tx(async (tx) => {
    const existing = await tx.query<{ id: number }>("select id from projects where key = $1", [
      data.project,
    ]);
    if (existing.length === 0) {
      await createProject(tx, actor, requireNew(data));
      return;
    }
    const access = await findProject(tx, actor, data.project);
    await changeProject(tx, access, data);
  });
};
