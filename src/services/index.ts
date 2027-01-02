/** Every use case: the web and MCP layers read and write data only through these. */
export { findProject, type ProjectAccess } from "./access.js";
export { getAttrs, setAttrs } from "./attrs.js";
export type * from "./contract.js";
export { defineProject } from "./define.js";
export { deleteProject, setPaused, setPriority } from "./manage.js";
export { listPages, setStatus } from "./pages.js";
export { countProjects, getProject, listChapters, listProjects } from "./read.js";
export { applyChanges } from "./changes.js";
export { listBatches, listEndedBatches } from "./batches.js";
export { claim, expireBatches, keep, release } from "./work.js";
export { getTrend } from "./trend.js";
