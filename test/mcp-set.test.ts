import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/core/types.js";
import { mcpHandler } from "../src/mcp/server.js";
import { getAttrs } from "../src/services/attrs.js";
import { defineProject } from "../src/services/define.js";
import { listPages } from "../src/services/pages.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { callTool, type Handler } from "./helpers/mcp.js";
import { addUser } from "./helpers/user.js";

const owner: Actor = { userId: "owner", isAdmin: false };

let db: TestDb;
let handler: Handler;

beforeAll(async () => {
  db = await testDb("mcp_set");
  await addUser(db, "owner");
  await defineProject(db, owner, {
    project: "book",
    name: "The Book",
    statuses: ["todo", "done"],
    chapters: [
      { key: "ch1", pages: 4 },
      { key: "ch2", pages: 2 },
    ],
  });
  handler = mcpHandler(() => Promise.resolve({ db, actor: owner, client: {} }));
});

afterAll(async () => {
  await db.close();
});

describe("set attributes", () => {
  it("writes them on the project, a chapter and pages, and removes a null one", async () => {
    expect(await callTool(handler, "set", { ref: "book", attrs: { lang: "uk" } })).toEqual({
      text: "ok 0",
      isError: false,
    });
    expect(await callTool(handler, "set", { ref: "book-ch1", attrs: { source: "book one" } })).toEqual({
      text: "ok 0",
      isError: false,
    });
    expect(await callTool(handler, "set", { ref: "book-ch1-1-2", attrs: { note: "faded" } })).toEqual({
      text: "ok 2",
      isError: false,
    });

    expect(await getAttrs(db, owner, { project: "book" }, "*")).toEqual({ lang: "uk" });
    expect(await getAttrs(db, owner, { project: "book", chapter: "ch1" }, "*")).toEqual({
      source: "book one",
    });
    expect(await getAttrs(db, owner, { project: "book", chapter: "ch1", ranges: [{ from: 2, to: 2 }] }, "*")).toEqual({
      note: "faded",
    });

    await callTool(handler, "set", { ref: "book", attrs: { lang: null } });
    expect(await getAttrs(db, owner, { project: "book" }, "*")).toEqual({});
  });

  it("refuses a set without attrs or status", async () => {
    const answer = await callTool(handler, "set", { ref: "book" });
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("set needs attrs or status");
  });
});

describe("set status", () => {
  it("changes the pages of a range and counts only those that changed", async () => {
    expect(await callTool(handler, "set", { ref: "book-ch2-1-2", status: "done" })).toEqual({
      text: "ok 2",
      isError: false,
    });
    const again = await callTool(handler, "set", { ref: "book-ch2-1-2", status: "done" });
    expect(again.text).toBe("ok 0");

    const pages = await listPages(db, owner, {
      ref: { project: "book", chapter: "ch2", ranges: [{ from: 1, to: 2 }] },
    });
    expect(pages.map((page) => page.status)).toEqual(["done", "done"]);
  });

  it("refuses a status on a project", async () => {
    const answer = await callTool(handler, "set", { ref: "book", status: "done" });
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("status needs a chapter or pages");
  });

  it("refuses an unknown status and writes nothing", async () => {
    const answer = await callTool(handler, "set", {
      ref: "book-ch1-1-2",
      status: "nope",
      attrs: { mark: "x" },
    });
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain('Unknown status "nope"');
    expect(
      await getAttrs(db, owner, { project: "book", chapter: "ch1", ranges: [{ from: 1, to: 1 }] }, ["mark"]),
    ).toEqual({});
  });
});

describe("set many at once", () => {
  beforeAll(async () => {
    await db.query("update pages set status = 0");
  });

  const chapterAttrs = (chapter: string) => getAttrs(db, owner, { project: "book", chapter }, "*");
  const statusesOf = async (chapter: string) =>
    (await listPages(db, owner, { ref: { project: "book", chapter } })).map((page) => page.status);

  it("changes statuses and attributes of many chapters in one call", async () => {
    const result = await callTool(handler, "set", {
      items: [
        { ref: "book-ch1", status: "done", attrs: { many: "one" } },
        { ref: "book-ch2", attrs: { many: "two" } },
        { ref: "book-ch2-2", status: "done" },
      ],
    });
    expect(result).toEqual({ text: "ok 3 changes", isError: false });
    expect(await statusesOf("ch1")).toEqual(["done", "done", "done", "done"]);
    expect(await statusesOf("ch2")).toEqual(["todo", "done"]);
    expect(await chapterAttrs("ch1")).toMatchObject({ many: "one" });
    expect(await chapterAttrs("ch2")).toMatchObject({ many: "two" });
  });

  it("keeps none of them when one is refused, and says which", async () => {
    const result = await callTool(handler, "set", {
      items: [
        { ref: "book-ch2", status: "todo", attrs: { many: "changed" } },
        { ref: "book-ch9", status: "done" },
      ],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("book-ch9: ");
    expect(await statusesOf("ch2")).toEqual(["todo", "done"]);
    expect(await chapterAttrs("ch2")).toMatchObject({ many: "two" });
  });

  it("refuses items together with a ref, neither of them, and an item without a change", async () => {
    const items = [{ ref: "book-ch1", status: "todo" }];
    for (const args of [{ ref: "book-ch1", items }, { items, status: "done" }, {}, { items: [{ ref: "book" }] }]) {
      expect((await callTool(handler, "set", args)).isError).toBe(true);
    }
  });

  it("holds the write limit for the whole call", async () => {
    const attrs = { big: "x".repeat(2000) };
    const items = Array.from({ length: 700 }, () => ({ ref: "book-ch1-1-4", attrs }));
    const result = await callTool(handler, "set", { items });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("characters");
  });
});
