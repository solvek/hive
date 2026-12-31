/** Creating a project with its statuses, chapters and pages. Changing one is a later task. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { isKey } from "../core/refs.js";
import type { DefineProject, ProjectDefinition } from "./contract.js";

const PrioritySchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
const KeySchema = z.string().refine(isKey, "a key is 1 to 6 lowercase letters or digits");
const NameSchema = z.string().trim().min(1);

const ChapterSchema = z.object({
  key: KeySchema,
  name: NameSchema.optional(),
  pages: z.number().int().min(1).max(100000),
  priority: PrioritySchema.optional(),
});

const NewProjectSchema = z
  .object({
    project: KeySchema,
    name: NameSchema,
    statuses: z
      .array(NameSchema)
      .min(1)
      .max(20)
      .refine((list) => new Set(list).size === list.length, "statuses must be unique"),
    paused: z.boolean().optional(),
    priority: PrioritySchema.optional(),
    chapters: z.array(ChapterSchema).default([]),
  })
  .refine(
    (data) => new Set(data.chapters.map((chapter) => chapter.key)).size === data.chapters.length,
    "chapter keys must be unique",
  );

type ParsedDefinition = z.infer<typeof NewProjectSchema>;

function parseDefinition(input: ProjectDefinition): ParsedDefinition {
  const result = NewProjectSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue === undefined ? "" : issue.path.map(String).join(".");
    throw new HiveError("invalid", `${where}: ${issue?.message ?? "invalid project"}`);
  }
  return result.data;
}

export const defineProject: DefineProject = async (db, actor, input) => {
  const data = parseDefinition(input);
  await db.tx(async (tx) => {
    const taken = await tx.query<{ id: number }>("select id from projects where key = $1", [
      data.project,
    ]);
    if (taken.length > 0) {
      throw new HiveError("conflict", `Project "${data.project}" already exists`);
    }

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
      const inserted = await tx.query<{ id: number }>(
        "insert into chapters (project_id, key, name, priority, page_count) values ($1, $2, $3, $4, $5) returning id",
        [
          projectId,
          chapter.key,
          chapter.name ?? chapter.key,
          chapter.priority ?? data.priority ?? 1,
          chapter.pages,
        ],
      );
      const chapterId = inserted[0]?.id;
      if (chapterId === undefined) throw new Error("insert into chapters returned no row");
      await tx.query(
        "insert into pages (chapter_id, number) select $1, g from generate_series(1, $2) g",
        [chapterId, chapter.pages],
      );
    }
  });
};
