import { z } from "zod";
import { HiveError } from "../../core/errors.js";
import { parseRef } from "../../core/refs.js";
import type { ReadOptions } from "../../services/contract.js";
import { getProject, listChapters, listProjects } from "../../services/read.js";
import type { ToolDef } from "../contract.js";
import { orJson } from "../json.js";
import { formatChapter, formatProject } from "../format.js";

const input = z.object({
  ref: z.string().optional().describe('"proj" (its line, then its chapters) or "proj-ch"; omit for all projects'),
  counts: z.boolean().optional().describe("pages per status and busy pages"),
  status: z.string().optional().describe("with a ref: only chapters that have pages in this status"),
  attrs: orJson(z.union([z.literal("*"), z.literal("?"), z.array(z.string())]))
    .optional()
    .describe('attributes to show: listed names, "*" all with values, "?" names only'),
});

export const list: ToolDef<typeof input.shape> = {
  name: "list",
  description: "Lists your projects, one project with its chapters, or one chapter.",
  input,
  run: async ({ ref, counts, status, attrs }, { db, actor }) => {
    const options: ReadOptions = {};
    if (counts !== undefined) options.counts = counts;
    if (attrs !== undefined) options.attrs = attrs;

    if (ref === undefined) {
      if (status !== undefined) throw new HiveError("invalid", "status needs a project or a chapter");
      const projects = await listProjects(db, actor, options);
      return projects.map((project) => formatProject(project)).join("\n") || "no projects";
    }
    const target = parseRef(ref);
    if ("ranges" in target) throw new HiveError("invalid", "list takes a project or a chapter");
    const chapters = await listChapters(db, actor, target.project, {
      ...options,
      ...("chapter" in target ? { chapter: target.chapter } : {}),
      ...(status === undefined ? {} : { status }),
    });
    if ("chapter" in target && chapters.length === 0) {
      // With a status the list is also empty for a chapter that exists and has no such page.
      const exists =
        status !== undefined &&
        (await listChapters(db, actor, target.project, { chapter: target.chapter })).length > 0;
      if (!exists) throw new HiveError("not_found", `Chapter "${ref}" not found`);
    }
    const lines = chapters.map((chapter) => formatChapter(target.project, chapter));
    // A project ref starts with the project itself, so its notes are read without listing all projects.
    if (!("chapter" in target)) {
      lines.unshift(formatProject(await getProject(db, actor, target.project, options), true));
    }
    return lines.join("\n") || "no chapters";
  },
};
