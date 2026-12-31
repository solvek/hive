import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Actor } from "../src/core/types.js";
import type { ToolContext } from "../src/mcp/contract.js";
import { INSTRUCTIONS } from "../src/mcp/instructions.js";
import { mcpHandler } from "../src/mcp/server.js";
import { entry } from "../src/mcp/tools/index.js";
import { defineProject } from "../src/services/define.js";
import { testDb } from "./helpers/db.js";
import { callTool, rpc, type Era, type Handler } from "./helpers/mcp.js";

const ERAS: Era[] = ["2025-11-25", "2026-07-28"];
const owner: Actor = { userId: "owner", isAdmin: false };

let db: Awaited<ReturnType<typeof testDb>>;
let handler: Handler;

beforeAll(async () => {
  db = await testDb("mcp");
  await db.query(
    `insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
     values ('owner', 'Owner', 'owner@example.com', true, now(), now()),
            ('empty', 'Empty', 'empty@example.com', true, now(), now())`,
  );
  await defineProject(db, owner, {
    project: "scan",
    name: "Old scans",
    statuses: ["new", "in work", "done"],
    chapters: [
      { key: "f12", pages: 3 },
      { key: "f13", name: "Births", pages: 2, priority: 2 },
    ],
  });
  await defineProject(db, owner, { project: "bare", name: "Bare", statuses: ["new"], paused: true });
  await db.query(
    `update pages set status = 2 where number = 1 and chapter_id =
       (select id from chapters where key = 'f12')`,
  );
  await db.query(
    `insert into attributes (project_id, name, value)
     select p.id, 'lang', 'uk' from projects p where p.key = 'scan'`,
  );
  await db.query(
    `insert into attributes (project_id, chapter_id, name, value)
     select c.project_id, c.id, 'source', E'book one\\nbook two' from chapters c where c.key = 'f12'`,
  );
  handler = mcpHandler(() => Promise.resolve({ db, actor: owner, client: {} }));
});

afterAll(async () => {
  await db.close();
});

describe.each(ERAS)("a %s client", (era) => {
  it("lists the tools and calls one", async () => {
    const result = await rpc(handler, era, "tools/list");
    expect(result.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "list" })]),
    );
    expect((await callTool(handler, "list", {}, era)).text).toBe(
      'bare Bare paused\nscan "Old scans" high',
    );
  });
});

it("tells a 2026-07-28 client the instructions when it discovers the server", async () => {
  const result = await rpc(handler, "2026-07-28", "server/discover");
  expect(result.instructions).toBe(INSTRUCTIONS);
});

it("tells a 2025-11-25 client the instructions when it initializes", async () => {
  const result = await rpc(handler, "2025-11-25", "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test-harness", version: "9.8.7" },
  });
  expect(result.instructions).toBe(INSTRUCTIONS);
});

it("keeps the instructions under 2000 characters", () => {
  expect(INSTRUCTIONS.length).toBeLessThan(2000);
});

it("keeps the whole tools/list answer under 8000 characters", async () => {
  const result = await rpc(handler, "2026-07-28", "tools/list");
  expect(JSON.stringify(result).length).toBeLessThan(8000);
});

describe("list", () => {
  it("shows projects with counts and attributes", async () => {
    expect((await callTool(handler, "list", { counts: true, attrs: "*" })).text).toBe(
      [
        "bare Bare paused 0p",
        'scan "Old scans" high 5p new:4 done:1 lang=uk',
      ].join("\n"),
    );
  });

  it("shows a project and its chapters", async () => {
    expect((await callTool(handler, "list", { ref: "scan", counts: true, attrs: "*" })).text).toBe(
      [
        'scan "Old scans" high 5p new:4 "in work":0 done*:1 lang=uk',
        'scan-f12 3p new:2 done:1 source="book one\\nbook two"',
        'scan-f13 Births high 2p new:2',
      ].join("\n"),
    );
  });

  it("reads the attributes of one project without those of other projects", async () => {
    const { text } = await callTool(handler, "list", { ref: "scan", attrs: ["lang"] });
    expect(text.split("\n")[0]).toBe('scan "Old scans" high lang=uk');
    expect(text).not.toContain("bare");
  });

  it("shows only the chapters with pages in a status", async () => {
    const { text } = await callTool(handler, "list", { ref: "scan", status: "done" });
    expect(text.split("\n")).toEqual(['scan "Old scans" high', "scan-f12 3p"]);
    expect((await callTool(handler, "list", { ref: "scan-f13", status: "done", counts: true })).text).toBe(
      "no chapters",
    );
    expect((await callTool(handler, "list", { ref: "scan-f99", status: "done" })).isError).toBe(true);
    expect((await callTool(handler, "list", { status: "done" })).isError).toBe(true);
    expect((await callTool(handler, "list", { ref: "scan", status: "lost" })).isError).toBe(true);
  });

  it("shows one chapter, with names of attributes only", async () => {
    expect((await callTool(handler, "list", { ref: "scan-f12", attrs: "?" })).text).toBe(
      "scan-f12 3p source",
    );
  });

  it("says when there is nothing", async () => {
    expect((await callTool(handler, "list", { ref: "bare" })).text).toBe("bare Bare paused");
    const nobody: Actor = { userId: "empty", isAdmin: false };
    const other = mcpHandler(() => Promise.resolve({ db, actor: nobody, client: {} }));
    expect((await callTool(other, "list")).text).toBe("no projects");
  });

  it.each([
    ["none", 'not_found: Project "none" not found'],
    ["scan-zz", 'not_found: Chapter "scan-zz" not found'],
    ["scan-f12-1", "invalid: list takes a project or a chapter"],
    ["a b", 'invalid: Bad reference: "a b"'],
  ])("answers %s with a short error", async (ref, text) => {
    expect(await callTool(handler, "list", { ref })).toEqual({ text, isError: true });
  });
});

describe("the server", () => {
  const probe = entry({
    name: "probe",
    description: "Test only.",
    input: z.object({ fail: z.boolean().optional() }),
    run: ({ fail }, context: ToolContext) => {
      if (fail === true) return Promise.reject(new Error("password=secret"));
      return Promise.resolve(JSON.stringify(context.client));
    },
  });
  const probing = (): Handler =>
    mcpHandler(() => Promise.resolve({ db, actor: owner, client: { name: "app" } }), [probe]);

  it("adds the client info of the request to what the context knows", async () => {
    const answer = await callTool(probing(), "probe");
    expect(JSON.parse(answer.text)).toEqual({
      name: "app",
      harness: "test-harness",
      version: "9.8.7",
    });
  });

  it("keeps the context as it is when an older client sends none", async () => {
    const answer = await callTool(probing(), "probe", {}, "2025-11-25");
    expect(JSON.parse(answer.text)).toEqual({ name: "app" });
  });

  it("hides the message of an unexpected error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await callTool(probing(), "probe", { fail: true })).toEqual({
      text: "error: internal error",
      isError: true,
    });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
