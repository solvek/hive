import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/core/types.js";
import { mcpHandler } from "../src/mcp/server.js";
import { defineProject } from "../src/services/define.js";
import { testDb } from "./helpers/db.js";
import { callTool, type Handler } from "./helpers/mcp.js";
import { addUser } from "./helpers/user.js";

const owner: Actor = { userId: "owner", isAdmin: false };

let db: Awaited<ReturnType<typeof testDb>>;
let handler: Handler;

beforeAll(async () => {
  db = await testDb("mcp_work");
  await addUser(db, "owner");
  await defineProject(db, owner, {
    project: "book",
    name: "The Book",
    statuses: ["todo", "doing", "done"],
    chapters: [
      { key: "a", pages: 4 },
      { key: "z", pages: 3, priority: 2 },
    ],
  });
  handler = mcpHandler(() => Promise.resolve({ db, actor: owner, client: {} }));
});

afterAll(async () => {
  await db.close();
});

describe("claim, keep, release", () => {
  it("takes pages, keeps the batch, releases it with a status", async () => {
    const claimed = await callTool(handler, "claim", {
      ref: "book-a",
      size: 3,
      session: { name: "s1", harness: "cli", version: "1.0", attrs: { host: "a" } },
    });
    expect(claimed.isError).toBe(false);
    expect(claimed.text).toMatch(/^book-a-1-3#\d+ todo 60 min left$/);
    const batch = claimed.text.split(" ")[0] ?? "";

    expect((await callTool(handler, "pages", { ref: "book-a" })).text).toBe("1-3 todo busy\n4 todo");

    expect(await callTool(handler, "keep", { batches: [batch] })).toEqual({
      text: "ok",
      isError: false,
    });

    const released = await callTool(handler, "release", {
      batch,
      updates: [{ range: "1-2", status: "done", attrs: { note: "checked" } }],
    });
    expect(released).toEqual({ text: "ok", isError: false });
    expect((await callTool(handler, "pages", { ref: "book-a" })).text).toBe("1-2 done\n3-4 todo");

    expect(await callTool(handler, "keep", { batches: [batch] })).toEqual({
      text: `expired: ${batch}`,
      isError: false,
    });
  });

  it("answers none free when no free page is left", async () => {
    const first = await callTool(handler, "claim", { ref: "book-z", session: { name: "s2", harness: "cli", version: "1.0", attrs: {} } });
    expect(first.text).toMatch(/^book-z-1-3#\d+ todo 60 min left$/);

    expect(await callTool(handler, "claim", { ref: "book-z" })).toEqual({ text: "none free", isError: false });
  });

  it("takes a project's highest priority chapter first", async () => {
    await db.query("delete from batches");
    expect((await callTool(handler, "claim", { ref: "book", size: 2 })).text).toMatch(/^book-z-1-2#\d+ todo 60 min left$/);
  });

  it("takes the next batch with no arguments at all", async () => {
    await db.query("delete from batches");
    expect((await callTool(handler, "claim")).text).toMatch(/^book-z-1-3#\d+ todo 60 min left$/);
    expect((await callTool(handler, "claim", { status: "done" })).text).toMatch(/^book-a-1-2#\d+ 60 min left$/);
    await db.query("delete from batches");
  });

  it("refuses a range text that is not page numbers", async () => {
    const answer = await callTool(handler, "release", {
      batch: "book-z-1-2#1",
      updates: [{ range: "x-y" }],
    });
    expect(answer).toEqual({ text: "invalid: Bad page range: \"x-y\"", isError: true });
  });

  it("takes the session from the client when the call names none", async () => {
    const claimed = await callTool(handler, "claim", { ref: "book-a-1" });
    expect(claimed.text).toMatch(/^book-a-1#\d+ 60 min left$/);
    const rows = await db.query<{ session_name: string; harness: string; version: string }>(
      "select session_name, harness, version from batches where ref = $1",
      [claimed.text.split(" ")[0]],
    );
    expect(rows).toEqual([{ session_name: "test-harness", harness: "test-harness", version: "9.8.7" }]);
  });

  it("says which pages of a release were not in the batch, and changes nothing there", async () => {
    const claimed = await callTool(handler, "claim", { ref: "book-a-3-4" });
    const batch = claimed.text.split(" ")[0] ?? "";
    expect(batch).toMatch(/^book-a-3-4#\d+$/);

    const released = await callTool(handler, "release", {
      batch,
      updates: [{ range: "1-4,16-20", status: "doing" }],
    });
    expect(released).toEqual({ text: "ok, ignored 1-2,16-20", isError: false });
    expect((await callTool(handler, "pages", { ref: "book-a" })).text).toBe("1 done busy\n2 done\n3-4 doing");
  });

  it("answers plain ok when every page of the release was in the batch", async () => {
    const claimed = await callTool(handler, "claim", { ref: "book-z-3" });
    const batch = claimed.text.split(" ")[0] ?? "";
    expect(await callTool(handler, "release", { batch, updates: [{ range: "3" }] })).toEqual({
      text: "ok",
      isError: false,
    });
  });
});
