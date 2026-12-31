import { z } from "zod";

/** The value of a JSON string; anything else is returned as it is, for the schema to judge. */
function fromJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

/**
 * For arrays and objects in tool arguments: some models send them as a JSON string. tools/list
 * shows the schema as it is. Wrap the schema itself; `.optional()` goes outside.
 */
export function orJson<Schema extends z.ZodType>(schema: Schema) {
  return z.preprocess(fromJson, schema);
}
