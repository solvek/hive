import { z } from "zod";
import { HiveError } from "../../core/errors.js";
import { parseRef } from "../../core/refs.js";
import { applyChanges, MAX_CHANGES } from "../../services/changes.js";
import type { Change } from "../../services/contract.js";
import type { ToolDef } from "../contract.js";
import { orJson } from "../json.js";

const fields = {
  attrs: orJson(z.record(z.string(), z.string().nullable()))
    .optional()
    .describe("short notes by name; null removes one"),
  status: z.string().optional().describe("needs a chapter or pages ref"),
};

const input = z.object({
  ref: z.string().optional().describe('"proj", "proj-ch" or "proj-ch-45-84,108"'),
  ...fields,
  items: orJson(
    z
      .array(z.object({ ref: z.string(), attrs: fields.attrs, status: z.string().optional() }))
      .min(1)
      .max(MAX_CHANGES),
  )
    .optional()
    .describe("many changes in one call, all or none, in place of ref, attrs and status"),
});

type Item = NonNullable<z.infer<typeof input>["items"]>[number];

/** Copies only what was given: optional fields must not be set to undefined. */
function change({ ref, attrs, status }: Item): Change {
  const data: Change = { ref: parseRef(ref) };
  if (attrs !== undefined) data.attrs = attrs;
  if (status !== undefined) data.status = status;
  return data;
}

export const set: ToolDef<typeof input.shape> = {
  name: "set",
  description:
    "Sets attributes of a project, chapter or pages, or the status of a chapter or pages; many at once with items.",
  input,
  run: async ({ ref, attrs, status, items }, { db, actor }) => {
    if (items !== undefined) {
      if (ref !== undefined || attrs !== undefined || status !== undefined) {
        throw new HiveError("invalid", "set takes items or ref, not both");
      }
      const done = await applyChanges(db, actor, items.map(change));
      return `ok ${String(done.length)} changes`;
    }
    if (ref === undefined) throw new HiveError("invalid", "set needs ref or items");
    const done = await applyChanges(db, actor, [change({ ref, attrs, status })]);
    return `ok ${String(done[0] ?? 0)}`;
  },
};
