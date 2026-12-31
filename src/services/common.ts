import type { Priority } from "../core/types.js";
/** Checks and lookups that several services share. */
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import { mergeRanges, type Range } from "../core/ranges.js";
import type { Db } from "../db/contract.js";

/** The most pages a chapter can have, so also the highest page number. */
export const MAX_PAGE = 100000;
/** The most new pages one define call may add, over all its new chapters. */
export const MAX_NEW_PAGES = 100000;
/** The longest project, chapter, status or attribute name, in characters. */
export const MAX_NAME_LENGTH = 200;
/** The longest attribute value, in characters. */
export const MAX_VALUE_LENGTH = 10000;
/** The most attribute names one setAttrs call may change. */
export const MAX_NAMES_PER_CALL = 50;
/** The most characters one setAttrs call may write, counting every page of the target. */
export const MAX_WRITE_VOLUME = 5000000;

export const NO_NUL_MESSAGE = "must not contain a NUL character";
export function hasNoNul(text: string): boolean {
  return !text.includes("\u0000");
}

export const PrioritySchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
export const PageSchema = z.number().int().min(1).max(MAX_PAGE);
export const RangesSchema = z.array(
  z
    .object({ from: PageSchema, to: PageSchema })
    .refine((range) => range.from <= range.to, "a range ends before it starts"),
);

export function parseOrInvalid<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue === undefined ? "" : issue.path.map(String).join(".");
    throw new HiveError("invalid", `${what} ${where}`.trim() + `: ${issue?.message ?? "invalid"}`);
  }
  return result.data;
}

/** The ranges as one int4multirange parameter, such as "{[1,4],[10,25]}". Refuses impossible page numbers. */
export function multirange(ranges: readonly Range[]): string {
  const checked = parseOrInvalid(RangesSchema, ranges, "Pages");
  return `{${mergeRanges(checked).map((r) => `[${String(r.from)},${String(r.to)}]`).join(",")}}`;
}

export async function statusPosition(db: Db, projectId: number, name: string): Promise<number> {
  const rows = await db.query<{ position: number }>(
    "select position from statuses where project_id = $1 and name = $2",
    [projectId, name],
  );
  const position = rows[0]?.position;
  if (position === undefined) throw new HiveError("invalid", `Unknown status "${name}"`);
  return position;
}

export async function findChapter(db: Db, projectId: number, key: string): Promise<number> {
  const rows = await db.query<{ id: number }>("select id from chapters where project_id = $1 and key = $2", [
    projectId,
    key,
  ]);
  const id = rows[0]?.id;
  if (id === undefined) throw new HiveError("not_found", `Chapter "${key}" not found`);
  return id;
}

/** A stored priority; the database allows 0 to 2 only. */
export function toPriority(value: number): Priority {
  if (value === 0 || value === 1 || value === 2) return value;
  throw new Error(`Priority ${String(value)} is outside 0..2`);
}
