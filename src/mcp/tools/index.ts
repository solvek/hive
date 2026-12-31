/** Every tool of the server: a new tool is one import and one line in `tools`. */
import type { z } from "zod";
import type { ToolDef } from "../contract.js";
import { define } from "./define.js";
import { list } from "./list.js";
import { pages } from "./pages.js";
import { set } from "./set.js";
import { workTools } from "./work.js";

/** Hands one tool, with its own argument types, to whoever registers it. */
export type ToolEntry = (use: <Shape extends z.ZodRawShape>(tool: ToolDef<Shape>) => void) => void;

export function entry<Shape extends z.ZodRawShape>(tool: ToolDef<Shape>): ToolEntry {
  return (use) => {
    use(tool);
  };
}

export const tools: readonly ToolEntry[] = [
  entry(define),
  entry(list),
  entry(pages),
  entry(set),
  ...workTools,
];
