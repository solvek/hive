import type { Priority } from "../../core/types.js";

/** The priority names that MCP tools take, to the priority they stand for. */
export const PRIORITY_BY_NAME: Record<"low" | "normal" | "high", Priority> = { low: 0, normal: 1, high: 2 };
