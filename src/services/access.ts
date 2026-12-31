/** The one place that decides whether an actor may see a project. Every service starts with it. */
import { HiveError } from "../core/errors.js";
import type { Actor } from "../core/types.js";
import type { Db } from "../db/contract.js";

export interface ProjectAccess {
  id: number;
  ownerId: string;
  paused: boolean;
}

interface ProjectRow {
  id: number;
  owner_id: string;
  paused: boolean;
}

/** A project the actor does not own is "not_found", unless the actor is admin. */
export async function findProject(db: Db, actor: Actor, key: string): Promise<ProjectAccess> {
  const rows = await db.query<ProjectRow>(
    "select id, owner_id, paused from projects where key = $1",
    [key],
  );
  const row = rows[0];
  if (row === undefined || (row.owner_id !== actor.userId && !actor.isAdmin)) {
    throw new HiveError("not_found", `Project "${key}" not found`);
  }
  return { id: row.id, ownerId: row.owner_id, paused: row.paused };
}
