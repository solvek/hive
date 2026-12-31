import { z } from "zod";
import { PageSchema, PrioritySchema } from "../../services/common.js";
import type { ProjectDefinition } from "../../services/contract.js";
import { defineProject } from "../../services/define.js";
import type { ToolDef } from "../contract.js";
import { orJson } from "../json.js";

const ChapterInput = z.object({
  key: z.string().describe("1 to 6 lowercase letters or digits"),
  name: z.string().optional(),
  pages: PageSchema.optional().describe("page count; required for a new chapter"),
  priority: PrioritySchema.optional().describe("0 low, 1 normal, 2 high"),
  delete: z.boolean().optional().describe("remove the chapter"),
});

const input = z.object({
  project: z.string().describe("1 to 6 lowercase letters or digits"),
  name: z.string().optional().describe("required when the project is new"),
  statuses: orJson(z.array(z.string()))
    .optional()
    .describe("required when the project is new; fixed once pages exist"),
  final: orJson(z.array(z.string()))
    .optional()
    .describe("statuses that mean finished, such as done and duplicate; the last one by default"),
  paused: z.boolean().optional(),
  priority: PrioritySchema.optional().describe("0 low, 1 normal, 2 high; sets all chapters"),
  chapters: orJson(z.array(ChapterInput)).optional(),
});

type Args = z.infer<typeof input>;
type ChapterDefinition = NonNullable<ProjectDefinition["chapters"]>[number];

/** Copies only the fields that were given: optional fields must not be set to undefined. */
function chapterDefinition(chapter: z.infer<typeof ChapterInput>): ChapterDefinition {
  const data: ChapterDefinition = { key: chapter.key };
  if (chapter.name !== undefined) data.name = chapter.name;
  if (chapter.pages !== undefined) data.pages = chapter.pages;
  if (chapter.priority !== undefined) data.priority = chapter.priority;
  if (chapter.delete !== undefined) data.delete = chapter.delete;
  return data;
}

function definition(args: Args): ProjectDefinition {
  const data: ProjectDefinition = { project: args.project };
  if (args.name !== undefined) data.name = args.name;
  if (args.statuses !== undefined) data.statuses = args.statuses;
  if (args.final !== undefined) data.final = args.final;
  if (args.paused !== undefined) data.paused = args.paused;
  if (args.priority !== undefined) data.priority = args.priority;
  if (args.chapters !== undefined) data.chapters = args.chapters.map(chapterDefinition);
  return data;
}

export const define: ToolDef<typeof input.shape> = {
  name: "define",
  description:
    "Creates a project, or changes one of yours: name, paused, priority, final statuses and chapters. Page counts change and chapters are deleted only while untouched.",
  input,
  run: async (args, { db, actor }) => {
    const result = await defineProject(db, actor, definition(args));
    if (result.otherOwnerEmail !== null) return `ok, project of ${result.otherOwnerEmail}`;
    return `ok ${args.project}`;
  },
};
