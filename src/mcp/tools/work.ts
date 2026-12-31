/** Taking pages into work: the tools claim, keep and release. */
import { z } from "zod";
import { HiveError } from "../../core/errors.js";
import { formatRanges, parseRanges, type Range } from "../../core/ranges.js";
import { parseRef } from "../../core/refs.js";
import type { SessionInfo } from "../../core/types.js";
import type { ClaimRequest, ReleaseUpdate } from "../../services/contract.js";
import {
  claim as claimPages,
  keep as keepBatches,
  release as releaseBatch,
} from "../../services/work.js";
import type { ToolContext, ToolDef } from "../contract.js";
import { orJson } from "../json.js";
import { word } from "../format.js";
import { PRIORITY_BY_NAME } from "./priority.js";
import type { ToolEntry } from "./index.js";

const SessionArgs = z.object({
  name: z.string().min(1).optional(),
  harness: z.string().optional(),
  version: z.string().optional(),
  attrs: orJson(z.record(z.string(), z.string())).optional(),
});
type SessionArgs = z.infer<typeof SessionArgs>;

/** Missing fields come from the MCP client info, then from the OAuth client name. */
function sessionOf(given: SessionArgs | undefined, client: ToolContext["client"]): SessionInfo {
  return {
    name: given?.name ?? client.name ?? client.harness ?? "unknown",
    harness: given?.harness ?? client.harness ?? "unknown",
    version: given?.version ?? client.version ?? "unknown",
    attrs: given?.attrs ?? client.attrs ?? {},
  };
}

/** Whole minutes until the batch expires, rounded: a fresh batch has 60. */
function minutesLeft(expiresAt: Date): number {
  return Math.max(0, Math.round((expiresAt.getTime() - Date.now()) / 60_000));
}

const claimInput = z.object({
  ref: z
    .string()
    .optional()
    .describe('omit for any of your projects; or "proj", "proj-ch", "proj-ch-4,10-25" for given pages'),
  size: z.number().int().min(1).optional().describe("how many free pages; 10 by default, or all free pages of the given ranges"),
  status: z
    .string()
    .optional()
    .describe("kind of work: only pages now in this status, the stage before yours"),
  min_priority: z
    .enum(["low", "normal", "high"])
    .optional()
    .describe("only chapters of this priority or higher"),
  session: orJson(SessionArgs).optional().describe("shown to the owner: name it after your chat or task, attrs.url may link to it; the rest comes from the client"),
});

export const claimTool: ToolDef<typeof claimInput.shape> = {
  name: "claim",
  description:
    "Takes your next batch for an hour, highest priority first, of one status unless pages are named; answers with the batch reference for keep and release, then that status if you gave none.",
  input: claimInput,
  run: async ({ ref, size, status, min_priority, session }, context) => {
    const request: ClaimRequest = { session: sessionOf(session, context.client) };
    if (ref !== undefined) request.ref = parseRef(ref);
    if (size !== undefined) request.size = size;
    if (status !== undefined) request.status = status;
    if (min_priority !== undefined) request.minPriority = PRIORITY_BY_NAME[min_priority];

    const claimed = await claimPages(context.db, context.actor, request);
    if (claimed === null) return "none free";
    const kind = claimed.status === undefined ? "" : ` ${word(claimed.status)}`;
    return `${claimed.batch}${kind} ${String(minutesLeft(claimed.expiresAt))} min left`;
  },
};

const keepInput = z.object({
  batches: orJson(z.array(z.string().min(1)).min(1)).describe('batch references, such as "scan-f12-1-8#17"'),
});

export const keepTool: ToolDef<typeof keepInput.shape> = {
  name: "keep",
  description: "Gives your batches another hour from now; answers ok, or lists the expired ones.",
  input: keepInput,
  run: async ({ batches }, { db, actor }) => {
    const { expired } = await keepBatches(db, actor, batches);
    return expired.length === 0 ? "ok" : `expired: ${expired.join(",")}`;
  },
};

/** Page ranges as text, such as "1-40,45"; a malformed text is the agent's error. */
function rangesOf(text: string): Range[] {
  try {
    return parseRanges(text);
  } catch (error) {
    if (error instanceof RangeError) throw new HiveError("invalid", error.message);
    throw error;
  }
}

const releaseInput = z.object({
  batch: z.string().min(1).describe('the batch reference, such as "scan-f12-1-8#17"'),
  updates: orJson(
    z.array(
      z.object({
        range: z.string().min(1).describe('pages of the batch, such as "1-40,45"'),
        status: z.string().optional(),
        attrs: orJson(z.record(z.string(), z.string().nullable()))
          .optional()
          .describe("short notes by name; null removes one"),
      }),
    ),
  )
    .optional()
    .describe("status and attributes to set for ranges of the batch before it is freed"),
  reason: z.string().optional().describe("why the work is given back unfinished; the owner sees it"),
});

export const releaseTool: ToolDef<typeof releaseInput.shape> = {
  name: "release",
  description: "Frees the pages of a batch, optionally setting their status and attributes per range.",
  input: releaseInput,
  run: async ({ batch, updates, reason }, { db, actor }) => {
    const changes: ReleaseUpdate[] | undefined = updates?.map((update) => {
      const change: ReleaseUpdate = { ranges: rangesOf(update.range) };
      if (update.status !== undefined) change.status = update.status;
      if (update.attrs !== undefined) change.attrs = update.attrs;
      return change;
    });
    const { ignored } = await releaseBatch(db, actor, batch, changes, reason);
    return ignored.length === 0 ? "ok" : `ok, ignored ${formatRanges(ignored)}`;
  },
};

/** The three batch tools, registered together (type-only import of index.ts avoids a cycle). */
export const workTools: readonly ToolEntry[] = [
  (use) => {
    use(claimTool);
  },
  (use) => {
    use(keepTool);
  },
  (use) => {
    use(releaseTool);
  },
];
