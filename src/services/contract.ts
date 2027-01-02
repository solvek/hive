/**
 * Signatures of every use case. Implement each as `export const name: Type = async (...) => ...`.
 *
 * Rules for all of them:
 * - a project the actor does not own is "not_found", unless the actor is admin;
 * - expired batches are deleted before reading or claiming pages (expireBatches);
 * - SQL takes values only as parameters.
 */
import type { Db } from "../db/contract.js";
import type {
  Actor, Attrs, AttrQuery, ChapterSummary, Page, Priority, ProjectSummary, Ref, SessionInfo, Trend,
} from "../core/types.js";
import type { Range } from "../core/ranges.js";

export interface ReadOptions {
  counts?: boolean;
  attrs?: AttrQuery;
}

export interface ProjectDefinition {
  project: string;
  name?: string; // required when the project is new
  statuses?: string[]; // required when new; cannot change once pages exist
  final?: string[]; // the statuses that mean finished; a new project defaults to the last one
  paused?: boolean;
  priority?: Priority; // sets all chapters
  // pages required when new. Changing pages and delete work only on an untouched chapter: every page in
  // the first status, none held by a batch, none with attributes.
  chapters?: { key: string; name?: string; pages?: number; priority?: Priority; delete?: boolean }[];
}

/** otherOwnerEmail is set when an admin changed a project that another user owns. */
export interface DefineResult {
  otherOwnerEmail: string | null;
}
export type DefineProject = (db: Db, actor: Actor, input: ProjectDefinition) => Promise<DefineResult>;
/** ownerId defaults to the actor; only an admin may pass another one. */
export type ListProjects = (db: Db, actor: Actor, options: ReadOptions & { ownerId?: string }) => Promise<ProjectSummary[]>;
export type GetProject = (db: Db, actor: Actor, project: string, options: ReadOptions) => Promise<ProjectSummary>;
/** Number of projects of each owner who has any, by user id; admin only. */
export type CountProjects = (db: Db, actor: Actor) => Promise<Map<string, number>>;
/** chapter: only that one; status: only chapters with a page in it. An empty list when none matches. */
export type ListChapters = (db: Db, actor: Actor, project: string, options: ReadOptions & { chapter?: string; status?: string }) => Promise<ChapterSummary[]>;
export type DeleteProject = (db: Db, actor: Actor, project: string) => Promise<void>;
export type SetPaused = (db: Db, actor: Actor, project: string, paused: boolean) => Promise<void>;
/** chapter omitted: all chapters of the project. */
export type SetPriority = (db: Db, actor: Actor, project: string, priority: Priority, chapter?: string) => Promise<void>;

/** The last day of a project, or of one chapter of it. `now` is for tests. */
export type GetTrend = (db: Db, actor: Actor, project: string, options?: { chapter?: string; now?: Date }) => Promise<Trend>;

export interface PageQuery {
  ref: Ref; // chapter or ranges; a project ref means all its chapters
  status?: string;
  minPriority?: Priority;
  attrs?: AttrQuery;
  limit?: number; // default 500, at most 5000
  offset?: number;
}
export type ListPages = (db: Db, actor: Actor, query: PageQuery) => Promise<Page[]>;

export type GetAttrs = (db: Db, actor: Actor, ref: Ref, query: AttrQuery) => Promise<Attrs>;
/** null removes the attribute. A ref with ranges writes to every page of them. */
export type SetAttrs = (db: Db, actor: Actor, ref: Ref, attrs: Record<string, string | null>) => Promise<void>;
export type SetStatus = (db: Db, actor: Actor, ref: Ref, status: string) => Promise<number>; // pages changed

/** One change of a ref: its status (of pages), its attributes, or both. */
export interface Change {
  ref: Ref;
  status?: string;
  attrs?: Record<string, string | null>;
}
/**
 * All the changes or none. Returns for each the pages whose status changed, or without a status the
 * pages the ref names.
 */
export type ApplyChanges = (db: Db, actor: Actor, changes: Change[]) => Promise<number[]>;

export interface ClaimRequest {
  ref?: Ref; // project, chapter or ranges; absent: any project of the actor that is not paused
  size?: number; // how many free pages; default 10 for a project or chapter ref, all free ones for ranges
  status?: string;
  minPriority?: Priority;
  session: SessionInfo;
}
export interface Claimed {
  batch: string; // "proj-ch-1-8#17": the pages, then the number that makes each claim unique
  ranges: Range[];
  expiresAt: Date;
  status?: string; // the one status of the pages, when the claim chose it
}
/**
 * null: nothing free. A paused project named by the ref throws "paused". Chapters are tried by highest
 * priority, then project and chapter key; a batch holds pages of one chapter. Without status and
 * ranges, the pages have one status, that of the first free one, and finished pages are left out.
 */
export type Claim = (db: Db, actor: Actor, request: ClaimRequest) => Promise<Claimed | null>;
/** Extends the actor's batches by 60 minutes; returns those that no longer exist. */
export type Keep = (db: Db, actor: Actor, batches: string[]) => Promise<{ expired: string[] }>;
export interface ReleaseUpdate {
  ranges: Range[];
  status?: string;
  attrs?: Record<string, string | null>;
}
/** ignored: the parts of the updates' ranges that the batch does not hold; nothing changes there. */
export interface Released {
  ignored: Range[];
}
/** reason: why the work is given back unfinished; without one the batch is done. */
export type Release = (
  db: Db,
  actor: Actor,
  batch: string,
  updates?: ReleaseUpdate[],
  reason?: string,
) => Promise<Released>;
export type ExpireBatches = (db: Db) => Promise<void>;

/** What is known of a batch, whether it is out or has ended. */
export interface BatchInfo {
  ref: string;
  number: number; // of the claim, as at the end of the ref
  project: { key: string; name: string; paused: boolean };
  chapter: { key: string; name: string; priority: Priority };
  ranges: Range[];
  session: SessionInfo;
  claimedBy?: string; // email, when someone other than the project's owner took it
  claimedAt: Date;
  keptAt: Date; // the last claim or keep
}
/** How many of the pages were in each status, in the project's order. */
export type StatusPages = { name: string; pages: number }[];
export interface BatchOverview extends BatchInfo {
  statuses: StatusPages;
  expiresAt: Date;
}
export interface EndedBatch extends BatchInfo {
  before?: StatusPages; // when taken; unknown for batches older than the record of it
  after: StatusPages;
  endedAt: Date;
  outcome: "done" | "rejected" | "expired";
  reason?: string; // of a rejected one
}
/** The batches out in the projects of ownerId (the actor by default; only an admin may pass another). */
export type ListBatches = (db: Db, actor: Actor, options?: { ownerId?: string }) => Promise<BatchOverview[]>;
/** The batches that ended there, the latest first: at most 100 are kept for an owner. */
export type ListEndedBatches = (db: Db, actor: Actor, options?: { ownerId?: string }) => Promise<EndedBatch[]>;
