import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/core/types.js";
import { mcpHandler } from "../src/mcp/server.js";
import { defineProject } from "../src/services/define.js";
import { testDb } from "./helpers/db.js";
import { callTool, type Handler } from "./helpers/mcp.js";

const owner: Actor = { userId: "owner", isAdmin: false };

let db: Awaited<ReturnType<typeof testDb>>;
let handler: Handler;

beforeAll(async () => {
  db = await testDb("mcp_pages");
  await db.query(
    `insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
     values ('owner', 'Owner', 'owner@example.com', true, now(), now())`,
  );
  await defineProject(db, owner, {
    project: "flat",
    name: "Flat",
    statuses: ["new", "done"],
    chapters: [{ key: "ch", pages: 100 }],
  });
  await defineProject(db, owner, {
    project: "book",
    name: "Book",
    statuses: ["new", "in work", "done"],
    chapters: [
      { key: "aa", pages: 100 },
      { key: "bb", name: "Second", pages: 4, priority: 2 },
    ],
  });
  await defineProject(db, owner, {
    project: "long",
    name: "Long",
    statuses: ["new"],
    chapters: [{ key: "ch", pages: 501 }],
  });
  await db.query(
    `update pages set status = 2 where number <= 80 and chapter_id =
       (select id from chapters where key = 'aa')`,
  );
  await db.query(
    `insert into attributes (project_id, chapter_id, page, name, value)
     select c.project_id, c.id, p, 'note', 'checked' from chapters c, generate_series(81, 90) p
     where c.key = 'aa'`,
  );
  handler = mcpHandler(() => Promise.resolve({ db, actor: owner, client: {} }));
});

afterAll(async () => {
  await db.close();
});

describe("pages", () => {
  it("prints 100 equal pages as one line", async () => {
    expect(await callTool(handler, "pages", { ref: "flat-ch" })).toEqual({
      text: "1-100 new",
      isError: false,
    });
  });

  it("prints runs of one chapter, with the chapter named as the ref", async () => {
    expect((await callTool(handler, "pages", { ref: "book-aa" })).text).toBe(
      "1-80 done\n81-100 new",
    );
  });

  it("prints the pages of a project, one line per run, each with its chapter", async () => {
    expect((await callTool(handler, "pages", { ref: "book" })).text).toBe(
      ["book-aa-1-80 done", "book-aa-81-100 new", "book-bb-1-4 new"].join("\n"),
    );
  });

  it("reads one page range", async () => {
    expect((await callTool(handler, "pages", { ref: "book-aa-78-82" })).text).toBe(
      "78-80 done\n81-82 new",
    );
  });

  it("filters by status", async () => {
    expect((await callTool(handler, "pages", { ref: "book", status: "done" })).text).toBe(
      "book-aa-1-80 done",
    );
    expect((await callTool(handler, "pages", { ref: "book-bb", status: "in work" })).text).toBe(
      "no pages",
    );
  });

  it("filters by the lowest priority of the chapter", async () => {
    expect((await callTool(handler, "pages", { ref: "book", min_priority: "high" })).text).toBe(
      "book-bb-1-4 new",
    );
    expect((await callTool(handler, "pages", { ref: "book", min_priority: "normal" })).text).toBe(
      ["book-aa-1-80 done", "book-aa-81-100 new", "book-bb-1-4 new"].join("\n"),
    );
    expect((await callTool(handler, "pages", { ref: "book-aa", min_priority: "high" })).text).toBe(
      "no pages",
    );
  });

  it("limits the number of pages read", async () => {
    expect((await callTool(handler, "pages", { ref: "book-aa", limit: 5 })).text).toBe("1-5 done\nmore: from 6");
  });

  it("says from which page the answer goes on when pages are left out", async () => {
    expect(await callTool(handler, "pages", { ref: "flat-ch", limit: 99 })).toEqual({
      text: "1-99 new\nmore: from 100",
      isError: false,
    });
  });

  it("reads 500 pages at most, and says so", async () => {
    expect((await callTool(handler, "pages", { ref: "long-ch" })).text).toBe("1-500 new\nmore: from 501");
  });

  it("says nothing more when every page was read", async () => {
    expect(await callTool(handler, "pages", { ref: "flat-ch", limit: 100 })).toEqual({
      text: "1-100 new",
      isError: false,
    });
  });

  it("shows the attributes of pages, with names only or with values", async () => {
    expect((await callTool(handler, "pages", { ref: "book-aa", attrs: "?" })).text).toBe(
      "1-80 done\n81-90 new note\n91-100 new",
    );
    expect((await callTool(handler, "pages", { ref: "book-aa", attrs: ["note"] })).text).toBe(
      "1-80 done\n81-90 new note=checked\n91-100 new",
    );
  });

  it("adds the counts of the chapter or of the project", async () => {
    expect((await callTool(handler, "pages", { ref: "book-aa", counts: true })).text).toBe(
      'book-aa 100p new:20 "in work":0 done:80\n1-80 done\n81-100 new',
    );
    expect((await callTool(handler, "pages", { ref: "book", counts: true, status: "done" })).text).toBe(
      'book 104p new:24 "in work":0 done:80\nbook-aa-1-80 done',
    );
  });

  it("says when there is nothing", async () => {
    expect((await callTool(handler, "pages", { ref: "book-bb", status: "done" })).text).toBe(
      "no pages",
    );
  });

  it.each([
    [{ ref: "book-zz" }, 'not_found: Chapter "book-zz" not found'],
    [{ ref: "none-aa" }, 'not_found: Project "none" not found'],
    [{ ref: "book", status: "lost" }, 'invalid: Unknown status "lost"'],
    [{ ref: "a b" }, 'invalid: Bad reference: "a b"'],
    [{ ref: "book-aa-0" }, "invalid: Bad reference: \"book-aa-0\""],
  ])("answers %j with a short error", async (args, text) => {
    expect(await callTool(handler, "pages", args)).toEqual({ text, isError: true });
  });
});
