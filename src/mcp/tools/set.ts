import { z } from "zod";
import { HiveError } from "../../core/errors.js";
import { mergeRanges } from "../../core/ranges.js";
import { parseRef } from "../../core/refs.js";
import type { Ref } from "../../core/types.js";
import { setAttrs } from "../../services/attrs.js";
import { setStatus } from "../../services/pages.js";
import type { ToolDef } from "../contract.js";

const input = z.object({
  ref: z.string().describe('"proj", "proj-ch" or "proj-ch-45-84,108"'),
  attrs: z
    .record(z.string(), z.string().nullable())
    .optional()
    .describe("attribute values; null removes the attribute"),
  status: z.string().optional().describe("needs a chapter or pages ref"),
});

/** Pages a ref names by its ranges; a project or a chapter names none. */
function pageCount(ref: Ref): number {
  if (!("ranges" in ref)) return 0;
  return mergeRanges(ref.ranges).reduce((sum, range) => sum + range.to - range.from + 1, 0);
}

export const set: ToolDef<typeof input.shape> = {
  name: "set",
  description: "Sets attributes of a project, chapter or pages, or the status of chapter or pages.",
  input,
  run: async ({ ref, attrs, status }, { db, actor }) => {
    const target = parseRef(ref);
    if (attrs === undefined && status === undefined) throw new HiveError("invalid", "set needs attrs or status");
    if (status !== undefined && !("chapter" in target)) {
      throw new HiveError("invalid", "status needs a chapter or pages");
    }

    const changed = await db.tx(async (tx) => {
      const statusChanged = status === undefined ? undefined : await setStatus(tx, actor, target, status);
      if (attrs !== undefined) await setAttrs(tx, actor, target, attrs);
      return statusChanged ?? pageCount(target);
    });
    return `ok ${String(changed)}`;
  },
};
