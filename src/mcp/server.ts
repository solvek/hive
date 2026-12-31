/** The MCP endpoint: stateless, one new server per request, both protocol eras. */
import {
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  McpServer,
  type CallToolResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { HiveError } from "../core/errors.js";
import type { ToolContext, ToolDef } from "./contract.js";
import { INSTRUCTIONS } from "./instructions.js";
import { tools, type ToolEntry } from "./tools/index.js";

/** Builds the context of one HTTP request; it may read the headers, not the body. */
export type GetContext = (request: Request) => Promise<ToolContext>;

/** The SDK types the envelope of a request as an empty object. */
const envelopeSchema = z.object({
  [CLIENT_INFO_META_KEY]: z.object({ name: z.string(), version: z.string() }),
});

function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

/** Expected failures are told to the agent; anything else is logged and kept from it. */
function errorResult(error: unknown): CallToolResult {
  if (error instanceof HiveError) {
    return { ...textResult(`${error.code}: ${error.message}`), isError: true };
  }
  console.error(error);
  return { ...textResult("error: internal error"), isError: true };
}

/** 2026-07-28 clients name themselves in every request, older ones only when they initialize. */
function withClientInfo(context: ToolContext, request: ServerContext): ToolContext {
  const envelope = envelopeSchema.safeParse(request.mcpReq.envelope);
  if (!envelope.success) return context;
  const info = envelope.data[CLIENT_INFO_META_KEY];
  return { ...context, client: { ...context.client, harness: info.name, version: info.version } };
}

function register<Shape extends z.ZodRawShape>(
  server: McpServer,
  tool: ToolDef<Shape>,
  context: ToolContext,
): void {
  const config = { description: tool.description, inputSchema: tool.input };
  server.registerTool(tool.name, config, async (args, request) => {
    try {
      return textResult(await tool.run(args, withClientInfo(context, request)));
    } catch (error) {
      return errorResult(error);
    }
  });
}

export function mcpHandler(
  getContext: GetContext,
  entries: readonly ToolEntry[] = tools,
): (request: Request) => Promise<Response> {
  const handler = createMcpHandler(async ({ requestInfo }) => {
    if (requestInfo === undefined) throw new Error("MCP is served over HTTP only");
    const context = await getContext(requestInfo);
    const server = new McpServer({ name: "hive", version: "1.0.0" }, { instructions: INSTRUCTIONS });
    for (const each of entries) {
      each((tool) => {
        register(server, tool, context);
      });
    }
    return server;
  });
  return (request) => handler.fetch(request);
}
