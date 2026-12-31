/** Parses and formats references such as "proj", "proj-ch" and "proj-ch-45-84,108". */
import { z } from "zod";
import { HiveError } from "./errors.js";
import { formatRanges, parseRanges } from "./ranges.js";
import type { Ref } from "./types.js";

const keySchema = z.string().regex(/^[a-z0-9]{1,6}$/);

/** A project or chapter key: 1 to 6 characters, lowercase letters and digits. */
export function isKey(s: string): boolean {
  return keySchema.safeParse(s).success;
}

function invalid(text: string): HiveError {
  return new HiveError("invalid", `Bad reference: "${text}"`);
}

/**
 * Splits at the first two dashes; the third part, which may contain dashes, holds the page ranges.
 * A batch reference ends with "#" and the number of its claim; as a reference to pages it is the same.
 */
export function parseRef(text: string): Ref {
  const firstDash = text.indexOf("-");
  const project = firstDash === -1 ? text : text.slice(0, firstDash);
  if (!isKey(project)) throw invalid(text);
  if (firstDash === -1) return { project };

  const rest = text.slice(firstDash + 1);
  const secondDash = rest.indexOf("-");
  const chapter = secondDash === -1 ? rest : rest.slice(0, secondDash);
  if (!isKey(chapter)) throw invalid(text);
  if (secondDash === -1) return { project, chapter };

  try {
    const pages = rest.slice(secondDash + 1).replace(/#\d+$/, "");
    return { project, chapter, ranges: parseRanges(pages) };
  } catch {
    throw invalid(text);
  }
}

/** The inverse of parseRef, in the compact form agents read. */
export function formatRef(ref: Ref): string {
  if (!("chapter" in ref)) return ref.project;
  if (!("ranges" in ref)) return `${ref.project}-${ref.chapter}`;
  return `${ref.project}-${ref.chapter}-${formatRanges(ref.ranges)}`;
}
