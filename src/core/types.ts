/** Shared domain types. Tasks implement against these; change them only if a task says so. */
import type { Range } from "./ranges.js";

export type Priority = 0 | 1 | 2; // low, normal, high

/** "proj", "proj-ch", "proj-ch-12" or "proj-ch-45-84,108" (one page is a range of one). */
export type Ref =
  | { project: string }
  | { project: string; chapter: string }
  | { project: string; chapter: string; ranges: Range[] };

export interface Actor {
  userId: string;
  isAdmin: boolean;
}

/** "none", a list of names, "*" (all with values) or "?" (names only). */
export type AttrQuery = "none" | "*" | "?" | string[];
export type Attrs = Record<string, string | null>; // value null: not asked for ("?")

export interface StatusCount {
  name: string;
  pages: number;
  final: boolean; // the status means finished
}
export interface Counts {
  total: number;
  busy: number;
  byStatus: StatusCount[]; // in the project's status order
}

export interface ProjectSummary {
  key: string;
  name: string;
  ownerId: string;
  paused: boolean;
  priority: Priority; // highest of its chapters, 1 without chapters
  counts?: Counts;
  attrs?: Attrs;
}
export interface ChapterSummary {
  key: string;
  name: string;
  priority: Priority;
  pageCount: number;
  counts?: Counts;
  attrs?: Attrs;
}
export interface SessionInfo {
  name: string;
  harness: string;
  version: string;
  attrs: Record<string, string>;
}
export interface Page {
  chapter: string;
  number: number;
  status: string;
  busy: boolean;
  session?: SessionInfo;
  attrs?: Attrs;
}
/** The pages of a chapter or a project by status over the last day. */
export interface Trend {
  end: Date; // the start of the newest half hour
  statuses: { name: string; final: boolean }[]; // in the project's status order
  /** One for each half hour, oldest first: pages by status position; null: nothing recorded yet. */
  points: (number[] | null)[];
}
