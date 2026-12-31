import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/core/types.js";
import { mcpHandler } from "../src/mcp/server.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { callTool, type Handler } from "./helpers/mcp.js";
import { addUser } from "./helpers/user.js";

const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const root: Actor = { userId: "root", isAdmin: true };

let db: TestDb;
let handler: Handler;
let strangerHandler: Handler;
let rootHandler: Handler;

beforeAll(async () => {
  db = await testDb("mcp_define");
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "root", true);
  handler = mcpHandler(() => Promise.resolve({ db, actor: owner, client: {} }));
  strangerHandler = mcpHandler(() => Promise.resolve({ db, actor: stranger, client: {} }));
  rootHandler = mcpHandler(() => Promise.resolve({ db, actor: root, client: {} }));
});

afterAll(async () => {
  await db.close();
});

describe("the define tool", () => {
  it("creates a project, then changes it", async () => {
    const created = await callTool(handler, "define", {
      project: "scan",
      name: "Old scans",
      statuses: ["new", "done"],
      chapters: [{ key: "f12", pages: 3 }],
    });
    expect(created).toEqual({ text: "ok scan", isError: false });

    const changed = await callTool(handler, "define", {
      project: "scan",
      name: "New scans",
      paused: true,
      chapters: [{ key: "f13", name: "Births", pages: 2, priority: 2 }],
    });
    expect(changed).toEqual({ text: "ok scan", isError: false });

    const projects = await callTool(handler, "list", {});
    expect(projects.text).toBe('scan "New scans" high paused');
    const chapters = await callTool(handler, "list", { ref: "scan" });
    expect(chapters.text).toBe('scan "New scans" high paused\nscan-f12 3p\nscan-f13 Births high 2p');
  });

  it("answers invalid with the reason when the key is bad", async () => {
    const answer = await callTool(handler, "define", {
      project: "Bad Key",
      name: "Bad",
      statuses: ["new"],
    });
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(/^invalid: Project project: a key is 1 to 6 lowercase letters or digits$/);
  });

  it("answers invalid when a new project has no statuses", async () => {
    const answer = await callTool(handler, "define", { project: "nostat", name: "No statuses" });
    expect(answer).toEqual({ text: "invalid: statuses: required when the project is new", isError: true });
  });

  it("answers conflict when another owner's key is taken, and changes nothing", async () => {
    const answer = await callTool(strangerHandler, "define", { project: "scan", name: "Mine" });
    expect(answer).toEqual({ text: 'conflict: Key "scan" is taken', isError: true });
    const projects = await callTool(handler, "list", {});
    expect(projects.text).toBe('scan "New scans" high paused');
  });

  it("answers conflict for a new project on a key that is taken", async () => {
    const answer = await callTool(strangerHandler, "define", {
      project: "scan",
      name: "Mine",
      statuses: ["new"],
    });
    expect(answer).toEqual({ text: 'conflict: Key "scan" is taken', isError: true });
  });

  it("answers with the owner's e-mail when an admin changes another owner's project", async () => {
    const answer = await callTool(rootHandler, "define", { project: "scan", name: "Admin name" });
    expect(answer).toEqual({ text: "ok, project of owner@example.com", isError: false });
    const projects = await callTool(handler, "list", {});
    expect(projects.text).toBe('scan "Admin name" high paused');
  });
});
