import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Actor } from "../src/core/types.js";
import { mcpHandler } from "../src/mcp/server.js";
import { getAttrs } from "../src/services/attrs.js";
import { listPages } from "../src/services/pages.js";
import { getProject, listChapters } from "../src/services/read.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { callTool, type Handler, rpc } from "./helpers/mcp.js";
import { addUser } from "./helpers/user.js";

const owner: Actor = { userId: "owner", isAdmin: false };
const json = JSON.stringify;
const listSchema = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      inputSchema: z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()).optional() }),
    }),
  ),
});

let db: TestDb;
let handler: Handler;

beforeAll(async () => {
  db = await testDb("mcp_json");
  await addUser(db, "owner");
  handler = mcpHandler(() => Promise.resolve({ db, actor: owner, client: {} }));
});

afterAll(async () => {
  await db.close();
});

/** Calls the tool and fails with its answer when it is an error. */
async function ok(name: string, args: Record<string, unknown>): Promise<string> {
  const result = await callTool(handler, name, args);
  if (result.isError) throw new Error(result.text);
  return result.text;
}

describe("arrays and objects sent as JSON strings", () => {
  it("are accepted by define", async () => {
    await ok("define", {
      project: "book",
      name: "The Book",
      statuses: json(["todo", "skip", "done"]),
      final: json(["skip", "done"]),
      chapters: json([{ key: "ch1", pages: 4 }]),
    });
    const project = await getProject(db, owner, "book", { counts: true });
    expect(project.counts?.total).toBe(4);
    expect(project.counts?.byStatus.map((status) => status.final)).toEqual([false, true, true]);
  });

  it("are accepted by set, for items and for attributes", async () => {
    await ok("set", { ref: "book", attrs: json({ lang: "uk" }) });
    await ok("set", { items: json([{ ref: "book-ch1-1", status: "skip", attrs: json({ note: "blank" }) }]) });
    expect(await getAttrs(db, owner, { project: "book" }, "*")).toEqual({ lang: "uk" });
    const [first] = await listPages(db, owner, { ref: { project: "book", chapter: "ch1" }, attrs: "*" });
    expect(first).toMatchObject({ status: "skip", attrs: { note: "blank" } });
  });

  it("are accepted by list and pages for the names of attributes", async () => {
    expect(await ok("list", { ref: "book", attrs: json(["lang"]) })).toContain("lang=uk");
    expect(await ok("pages", { ref: "book-ch1", attrs: json(["note"]) })).toContain("note=blank");
    expect(await ok("list", { ref: "book", attrs: "*" })).toContain("lang=uk");
  });

  it("are accepted by claim, keep and release", async () => {
    const answer = await ok("claim", { ref: "book-ch1", session: json({ name: "reader", attrs: json({ host: "a" }) }) });
    const batch = answer.split(" ")[0] ?? "";
    expect(await ok("keep", { batches: json([batch]) })).toBe("ok");
    await ok("release", { batch, updates: json([{ range: "2", status: "done", attrs: json({ note: "read" }) }]) });
    const chapters = await listChapters(db, owner, "book", { status: "done" });
    expect(chapters.map((chapter) => chapter.key)).toEqual(["ch1"]);
  });

  it("are still refused when the string is not JSON of the right shape", async () => {
    for (const chapters of ["ch2", "[{", json({ key: "ch2", pages: 1 })]) {
      const result = await callTool(handler, "define", { project: "book", chapters });
      expect(result.isError).toBe(true);
    }
  });

  it("do not change what tools/list says about them", async () => {
    const { tools } = listSchema.parse(await rpc(handler, "2026-07-28", "tools/list"));
    const byName = new Map(tools.map((tool) => [tool.name, tool.inputSchema]));
    expect(byName.get("define")?.required).toEqual(["project"]);
    expect(byName.get("define")?.properties.chapters).toMatchObject({ type: "array" });
    expect(byName.get("set")?.properties.items).toMatchObject({ type: "array", maxItems: 1000 });
    expect(byName.get("keep")?.required).toEqual(["batches"]);
    expect(byName.get("release")?.required).toEqual(["batch"]);
  });
});
