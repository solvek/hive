/** One tool = one file in src/mcp/tools exporting a ToolDef. */
import type { z } from "zod";
import type { Actor, SessionInfo } from "../core/types.js";
import type { Db } from "../db/contract.js";

export interface ToolContext {
  db: Db;
  actor: Actor;
  client: Partial<SessionInfo>; // from the MCP client info and the OAuth client name
}
export interface ToolDef<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string; // one or two short sentences
  input: z.ZodObject<Shape>;
  run: (args: z.infer<z.ZodObject<Shape>>, context: ToolContext) => Promise<string>; // compact text
}
