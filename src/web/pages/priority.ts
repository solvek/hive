import type { Priority } from "../../core/types.js";

/** The values of the priority selects, as the forms send them, to the priority they stand for. */
export const PRIORITY_BY_VALUE = { "0": 0, "1": 1, "2": 2 } as const satisfies Record<string, Priority>;

/** The priorities in the order of the selects: low, normal, high. */
export const PRIORITIES: readonly Priority[] = [0, 1, 2];
