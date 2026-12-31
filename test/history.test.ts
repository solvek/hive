import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor, SessionInfo } from "../src/core/types.js";
import { mcpHandler } from "../src/mcp/server.js";
import { listBatches, listEndedBatches } from "../src/services/batches.js";
import { defineProject } from "../src/services/define.js";
import { deleteProject } from "../src/services/manage.js";
import { setStatus } from "../src/services/pages.js";
import { claim, expireBatches, release } from "../src/services/work.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { callTool } from "./helpers/mcp.js";
import { addUser } from "./helpers/user.js";

const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const session: SessionInfo = { name: "run", harness: "cli", version: "1", attrs: {} };

let db: TestDb;

beforeAll(async () => {
  db = await testDb("history");
  await addUser(db, "owner");
  await addUser(db, "stranger");
});

beforeEach(async () => {
  await db.query("delete from projects");
  for (const [key, actor] of [["book", owner], ["other", stranger]] as const) {
    await defineProject(db, actor, {
      project: key,
      name: key,
      statuses: ["new", "read", "done"],
      chapters: [{ key: "ch1", pages: 500 }],
    });
  }
});

afterAll(async () => {
  await db.close();
});

/** Claims the next pages of the project and returns the batch. */
async function take(actor: Actor, project: string, size = 2): Promise<string> {
  const claimed = await claim(db, actor, { ref: { project }, size, session });
  if (claimed === null) throw new Error("nothing free");
  return claimed.batch;
}

const ended = (actor: Actor) => listEndedBatches(db, actor);

describe("an ended batch", () => {
  it("is kept as completed, with what its pages were before and after", async () => {
    const batch = await take(owner, "book", 3);
    await setStatus(db, owner, { project: "book", chapter: "ch1", ranges: [{ from: 1, to: 1 }] }, "read");
    await release(db, owner, batch, [{ ranges: [{ from: 2, to: 2 }], status: "done" }]);

    const [record] = await ended(owner);
    expect(record).toMatchObject({
      ref: batch,
      outcome: "done",
      ranges: [{ from: 1, to: 3 }],
      before: [{ name: "new", pages: 3 }],
      after: [{ name: "new", pages: 1 }, { name: "read", pages: 1 }, { name: "done", pages: 1 }],
      session: { name: "run" },
    });
    expect(record?.reason).toBeUndefined();
    expect(await listBatches(db, owner)).toEqual([]);
  });

  it("is rejected when the agent gives a reason, also through MCP", async () => {
    const batch = await take(owner, "book");
    const handler = mcpHandler(() => Promise.resolve({ db, actor: owner, client: {} }));
    const answer = await callTool(handler, "release", { batch, reason: "  the scans are missing " });
    expect(answer).toEqual({ text: "ok", isError: false });
    expect(await ended(owner)).toMatchObject([{ outcome: "rejected", reason: "the scans are missing" }]);
  });

  it("refuses a reason that is too long and keeps the batch", async () => {
    const batch = await take(owner, "book");
    await expect(release(db, owner, batch, [], "x".repeat(501))).rejects.toMatchObject({ code: "invalid" });
    expect(await listBatches(db, owner)).toHaveLength(1);
    expect(await ended(owner)).toEqual([]);
  });

  it("is expired when its hour ran out, at the moment it ran out", async () => {
    await take(owner, "book");
    await db.query("update batches set expires_at = now() - interval '5 minutes'");
    await expireBatches(db);

    const [record] = await ended(owner);
    expect(record?.outcome).toBe("expired");
    expect((record?.endedAt.getTime() ?? 0) - (record?.keptAt.getTime() ?? 0)).toBe(3_600_000);
    const busy = await db.query<{ n: number }>("select count(batch_id)::int n from pages");
    expect(busy[0]?.n).toBe(0);
  });

  it("goes with its project", async () => {
    await release(db, owner, await take(owner, "book"));
    await deleteProject(db, owner, "book");
    expect(await db.query("select 1 from batch_history")).toEqual([]);
  });
});

describe("the history of an owner", () => {
  it("keeps the latest 100, the latest first, and leaves other owners alone", async () => {
    await release(db, stranger, await take(stranger, "other"));
    const taken: string[] = [];
    for (let i = 0; i < 102; i += 1) {
      const batch = await take(owner, "book", 1);
      taken.push(batch);
      await release(db, owner, batch);
    }

    const records = await ended(owner);
    expect(records).toHaveLength(100);
    expect(records[0]?.ref).toBe(taken.at(-1));
    expect(records.at(-1)?.ref).toBe(taken[2]);
    expect(await ended(stranger)).toHaveLength(1);
    const stored = await db.query<{ n: number }>("select count(*)::int n from batch_history");
    expect(stored[0]?.n).toBe(101);
  });

  it("is another owner's for an admin only", async () => {
    await expect(listEndedBatches(db, owner, { ownerId: "stranger" })).rejects.toMatchObject({ code: "forbidden" });
    const admin: Actor = { userId: "owner", isAdmin: true };
    await release(db, stranger, await take(stranger, "other"));
    expect(await listEndedBatches(db, admin, { ownerId: "stranger" })).toHaveLength(1);
  });
});
