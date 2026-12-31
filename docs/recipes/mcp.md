# MCP tools

## Add a tool
1. Create `src/mcp/tools/<name>.ts` exporting a `ToolDef` (`src/mcp/contract.ts`); `list.ts` is the example.
2. Add one import and one `entry(<tool>),` line in `src/mcp/tools/index.ts`.

- `input` is a `z.object`; describe an argument only when its name is not enough.
- `run` calls services only, never SQL, and returns compact text built with `src/mcp/format.ts`
  (`formatProject`, `formatChapter`, `formatCounts`, `formatAttrs`, `formatRuns`; `word` quotes user data).
- Parse reference strings with `parseRef`. Throw `HiveError`: the agent gets `code: message`.
  Arguments that do not match the schema are refused by the SDK.
- `context.client` holds what is known about the calling client; 2025-era clients may send nothing.
- Keep `description` to one or two short sentences: a test limits `tools/list` to 8000 characters.

## Server instructions
`src/mcp/instructions.ts`: what holds for all tools together (the work loop, how to write attributes). Change it with
the behaviour it describes, say nothing a tool schema already says, and keep it under 2,000 characters (a test).

## Test a tool
`test/helpers/mcp.ts` sends real requests, no network needed:

```ts
const handler = mcpHandler(() => Promise.resolve({ db, actor, client: {} })); // db = await testDb("<name>")
const answer = await callTool(handler, "list", { ref: "scan" }); // { text, isError }
```

A 2026-07-28 request is the default; pass `"2025-11-25"` as the fourth argument for the older era.

## Serving
`mcpHandler(getContext)` (`src/mcp/server.ts`) is `(Request) => Promise<Response>`. `getContext` runs for
every request and must not read the body. It does no authorization: check the token before calling it.
