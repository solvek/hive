/** Sends MCP requests to a handler as a client of either protocol era would. */
import { z } from "zod";

export type Era = "2025-11-25" | "2026-07-28";
export type Handler = (request: Request) => Promise<Response>;

const CLIENT = { name: "test-harness", version: "9.8.7" };

const answerSchema = z.object({ result: z.record(z.string(), z.unknown()) });
const toolResultSchema = z.object({
  content: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
  isError: z.boolean().optional(),
});

/** The `result` of one JSON-RPC call; the answer may come as JSON or as one SSE event. */
export async function rpc(
  handler: Handler,
  era: Era,
  method: string,
  params: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const headers = new Headers({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": era,
  });
  let sent = params;
  if (era === "2026-07-28") {
    headers.set("mcp-method", method);
    if (typeof params.name === "string") headers.set("mcp-name", params.name);
    sent = {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": era,
        "io.modelcontextprotocol/clientInfo": CLIENT,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    };
  }
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: sent });
  const response = await handler(new Request("http://localhost/mcp", { method: "POST", headers, body }));
  const text = await response.text();
  const data = /^data: (.+)$/m.exec(text)?.[1] ?? text;
  return answerSchema.parse(JSON.parse(data)).result;
}

export async function callTool(
  handler: Handler,
  name: string,
  args: Record<string, unknown> = {},
  era: Era = "2026-07-28",
): Promise<{ text: string; isError: boolean }> {
  const result = await rpc(handler, era, "tools/call", { name, arguments: args });
  const { content, isError } = toolResultSchema.parse(result);
  return { text: content[0].text, isError: isError ?? false };
}
