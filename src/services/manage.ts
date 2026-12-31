/** Deleting, pausing and prioritizing a project or its chapters. Every call goes through findProject. */
import { HiveError } from "../core/errors.js";
import { findProject } from "./access.js";
import type { DeleteProject, SetPaused, SetPriority } from "./contract.js";

/** The database deletes statuses, chapters, pages, attributes and batches with the project. */
export const deleteProject: DeleteProject = async (db, actor, project) => {
  const access = await findProject(db, actor, project);
  await db.query("delete from projects where id = $1", [access.id]);
};

export const setPaused: SetPaused = async (db, actor, project, paused) => {
  const access = await findProject(db, actor, project);
  await db.query("update projects set paused = $2 where id = $1", [access.id, paused]);
};

export const setPriority: SetPriority = async (db, actor, project, priority, chapter) => {
  const access = await findProject(db, actor, project);
  if (chapter === undefined) {
    await db.query("update chapters set priority = $2 where project_id = $1", [
      access.id,
      priority,
    ]);
    return;
  }
  const updated = await db.query<{ id: number }>(
    "update chapters set priority = $3 where project_id = $1 and key = $2 returning id",
    [access.id, chapter, priority],
  );
  if (updated.length === 0) {
    throw new HiveError("not_found", `Chapter "${chapter}" not found`);
  }
};
