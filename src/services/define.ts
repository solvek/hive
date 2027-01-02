/** Creating a project with its statuses, chapters and pages, and changing an existing one of the actor's. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { isKey } from "../core/refs.js";
import type { Actor, Priority } from "../core/types.js";
import type { Db } from "../db/contract.js";
import {
  hasNoNul,
  MAX_NAME_LENGTH,
  MAX_NEW_PAGES,
  NO_NUL_MESSAGE,
  parseOrInvalid,
  PageSchema,
  PrioritySchema,
} from "./common.js";
import type { DefineProject, DefineResult } from "./contract.js";
import { expireBatches } from "./work.js";
import { recordTrend } from "./trend.js";

const KeySchema = z.string().refine(isKey, "a key is 1 to 6 lowercase letters or digits");
const NameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_NAME_LENGTH)
  .refine(hasNoNul, NO_NUL_MESSAGE);
const StatusesSchema = z
  .array(NameSchema)
  .min(1)
  .max(20)
  .refine((list) => new Set(list).size === list.length, "statuses must be unique");

const ChapterSchema = z.object({
  key: KeySchema,
  name: NameSchema.optional(),
  pages: PageSchema.optional(),
  priority: PrioritySchema.optional(),
  delete: z.boolean().optional(),
});

/** Shape of any definition. Whether name, statuses and pages are required depends on the project being new. */
const DefinitionSchema = z
  .object({
    project: KeySchema,
    name: NameSchema.optional(),
    statuses: StatusesSchema.optional(),
    final: z.array(NameSchema).optional(),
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
  final: string[];
  paused: boolean | undefined;
  priority: Priority | undefined;
  chapters: NewChapter[];
}

function invalid(message: string): HiveError {
  return new HiveError("invalid", message);
}

/** A new chapter needs its pages. */
function requireNewChapter(chapter: Definition["chapters"][number]): NewChapter {
  if (chapter.delete === true) throw invalid(`chapters.${chapter.key}: there is no such chapter to delete`);
  if (chapter.pages === undefined) {
    throw invalid(`chapters.${chapter.key}.pages: required when the chapter is new`);
  }
  return { key: chapter.key, name: chapter.name, pages: chapter.pages, priority: chapter.priority };
}

/** One define call adds at most MAX_NEW_PAGES pages, so a single call cannot fill the database. */
function checkNewPages(chapters: NewChapter[], grown = 0): void {
  const total = chapters.reduce((sum, chapter) => sum + chapter.pages, grown);
  if (total > MAX_NEW_PAGES) {
    throw invalid(`chapters: at most ${String(MAX_NEW_PAGES)} new pages in one call, this one adds ${String(total)}`);
  }
}

/** The final statuses must be statuses of the project, and one must be left to work on. */
function checkFinal(final: string[], statuses: string[]): string[] {
  const unknown = final.find((name) => !statuses.includes(name));
  if (unknown !== undefined) throw invalid(`final: "${unknown}" is not a status of the project`);
  if (statuses.every((name) => final.includes(name))) throw invalid("final: one status must not be final");
  return final;
}

/** A new project needs a name, statuses, and pages for every chapter. */
function requireNew(data: Definition): NewProject {
  if (data.name === undefined) throw invalid("name: required when the project is new");
  if (data.statuses === undefined) throw invalid("statuses: required when the project is new");
  const chapters = data.chapters.map(requireNewChapter);
  checkNewPages(chapters);
  return {
    project: data.project,
    name: data.name,
    statuses: data.statuses,
    final: checkFinal(data.final ?? (data.statuses.length > 1 ? data.statuses.slice(-1) : []), data.statuses),
    paused: data.paused,
    priority: data.priority,
    chapters,
  };
}

async function insertChapter(
  tx: Db,
  projectId: number,
  chapter: { key: string; name: string; priority: Priority; pages: number },
): Promise<number> {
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
  return chapterId;
}

async function createProject(tx: Db, actor: Actor, data: NewProject): Promise<void> {
  const created = await tx.query<{ id: number }>(
    "insert into projects (owner_id, key, name, paused) values ($1, $2, $3, $4) on conflict (key) do nothing returning id",
    [actor.userId, data.project, data.name, data.paused ?? false],
  );
  const projectId = created[0]?.id;
  // Another call created the key after this one looked for it.
  if (projectId === undefined) throw new HiveError("conflict", `Project "${data.project}" already exists`);

  await tx.query(
    `insert into statuses (project_id, position, name, final)
     select $1, n - 1, s, s = any($3::text[]) from unnest($2::text[]) with ordinality as u(s, n)`,
    [projectId, data.statuses, data.final],
  );

  const added: number[] = [];
  for (const chapter of data.chapters) {
    added.push(
      await insertChapter(tx, projectId, {
        key: chapter.key,
        name: chapter.name ?? chapter.key,
        priority: chapter.priority ?? data.priority ?? 1,
        pages: chapter.pages,
      }),
    );
  }
  await recordTrend(tx, added);
}

/**
 * Refuses a chapter that work has started on. Its pages stay locked, so none can change until the
 * call ends; a claim waits for the lock on the project.
 */
async function requireUntouched(tx: Db, chapterId: number, key: string): Promise<void> {
  await tx.query("select 1 from pages where chapter_id = $1 for update", [chapterId]);
  const rows = await tx.query<{ touched: boolean }>(
    `select exists (select 1 from pages where chapter_id = $1 and (status <> 0 or batch_id is not null))
         or exists (select 1 from attributes where chapter_id = $1 and page is not null) as touched`,
    [chapterId],
  );
  if (rows[0]?.touched !== false) {
    throw new HiveError(
      "conflict",
      `Chapter "${key}" has work on it: pages can change and the chapter can be deleted only while every page ` +
        "is in the first status, not held and without attributes",
    );
  }
}

/** Adds or removes the last pages of an untouched chapter. */
async function resizeChapter(tx: Db, chapterId: number, from: number, to: number): Promise<void> {
  await tx.query("delete from pages where chapter_id = $1 and number > $2", [chapterId, to]);
  await tx.query("insert into pages (chapter_id, number) select $1, g from generate_series($2::int, $3::int) g", [
    chapterId,
    from + 1,
    to,
  ]);
  await tx.query("update chapters set page_count = $2 where id = $1", [chapterId, to]);
}

/** Statuses are fixed once pages exist; equal values are accepted. */
async function changeProject(tx: Db, projectId: number, data: Definition): Promise<void> {
  // Changes of one project run one after another, so two calls cannot both add a chapter; claims wait too.
  await tx.query("select id from projects where id = $1 for no key update", [projectId]);
  const statuses = await tx.query<{ name: string }>(
    "select name from statuses where project_id = $1 order by position",
    [projectId],
  );
  if (data.statuses !== undefined && !sameList(statuses.map((row) => row.name), data.statuses)) {
    throw invalid("statuses: cannot change once the project exists");
  }

  const chapters = await tx.query<{ id: number; key: string; page_count: number }>(
    "select id, key, page_count from chapters where project_id = $1",
    [projectId],
  );
  const known = new Map(chapters.map((row) => [row.key, row]));
  const added: NewChapter[] = [];
  const recounted: number[] = []; // chapters whose pages by status are new
  let grown = 0;
  for (const chapter of data.chapters) {
    const stored = known.get(chapter.key);
    if (stored === undefined) {
      added.push(requireNewChapter(chapter));
    } else if (chapter.delete === true) {
      await requireUntouched(tx, stored.id, chapter.key);
      await tx.query("delete from chapters where id = $1", [stored.id]);
      known.delete(chapter.key);
    } else if (chapter.pages !== undefined && chapter.pages !== stored.page_count) {
      await requireUntouched(tx, stored.id, chapter.key);
      grown += Math.max(0, chapter.pages - stored.page_count);
      await resizeChapter(tx, stored.id, stored.page_count, chapter.pages);
      recounted.push(stored.id);
    }
  }
  checkNewPages(added, grown);

  if (data.final !== undefined) {
    checkFinal(data.final, statuses.map((row) => row.name));
    await tx.query("update statuses set final = name = any($2::text[]) where project_id = $1", [
      projectId,
      data.final,
    ]);
  }
  if (data.name !== undefined) {
    await tx.query("update projects set name = $2 where id = $1", [projectId, data.name]);
  }
  if (data.paused !== undefined) {
    await tx.query("update projects set paused = $2 where id = $1", [projectId, data.paused]);
  }
  if (data.priority !== undefined) {
    await tx.query("update chapters set priority = $2 where project_id = $1", [
      projectId,
      data.priority,
    ]);
  }

  for (const chapter of added) {
    recounted.push(
      await insertChapter(tx, projectId, {
        key: chapter.key,
        name: chapter.name ?? chapter.key,
        priority: chapter.priority ?? data.priority ?? 1,
        pages: chapter.pages,
      }),
    );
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
  await recordTrend(tx, recounted);
}

function sameList(stored: string[], wanted: string[]): boolean {
  return stored.length === wanted.length && stored.every((name, i) => name === wanted[i]);
}

/** The e-mail of the owner, when the actor changed a project that another user owns; null otherwise. */
async function otherOwnerEmail(tx: Db, actor: Actor, ownerId: string): Promise<string | null> {
  if (ownerId === actor.userId) return null;
  const rows = await tx.query<{ email: string }>('select email from "user" where id = $1', [ownerId]);
  const email = rows[0]?.email;
  if (email === undefined) throw new Error("project owner has no user row");
  return email;
}

export const defineProject: DefineProject = async (db, actor, input): Promise<DefineResult> => {
  const data = parseOrInvalid(DefinitionSchema, input, "Project");
  // A batch that ran out no longer counts as work on a chapter.
  await expireBatches(db);
  return db.tx(async (tx): Promise<DefineResult> => {
    const existing = await tx.query<{ id: number; owner_id: string }>(
      "select id, owner_id from projects where key = $1",
      [data.project],
    );
    const row = existing[0];
    if (row === undefined) {
      await createProject(tx, actor, requireNew(data));
      return { otherOwnerEmail: null };
    }
    // A key of another owner is taken: only an admin may change that project, and says whose it is.
    if (row.owner_id !== actor.userId && !actor.isAdmin) {
      throw new HiveError("conflict", `Key "${data.project}" is taken`);
    }
    await changeProject(tx, row.id, data);
    return { otherOwnerEmail: await otherOwnerEmail(tx, actor, row.owner_id) };
  });
};
