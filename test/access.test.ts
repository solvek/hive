import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Actor } from "../src/core/types.js";
import { findProject } from "../src/services/access.js";
import { defineProject } from "../src/services/define.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

let db: TestDb;

beforeAll(async () => {
  db = await testDb("access");
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "root", true);
  await defineProject(db, { userId: "owner", isAdmin: false }, {
    project: "book",
    name: "The Book",
    statuses: ["todo"],
    paused: true,
  });
});

async function failure(promise: Promise<unknown>): Promise<HiveError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HiveError) return error;
    throw error;
  }
  throw new Error("expected a HiveError");
}

afterAll(async () => {
  await db.close();
});

describe("findProject", () => {
  it("gives the id, owner and paused flag to the owner", async () => {
    const actor: Actor = { userId: "owner", isAdmin: false };
    const found = await findProject(db, actor, "book");
    expect(found.id).toBeGreaterThan(0);
    expect(found.ownerId).toBe("owner");
    expect(found.paused).toBe(true);
  });

  it("gives not_found to another user, as if the project did not exist", async () => {
    const actor: Actor = { userId: "stranger", isAdmin: false };
    const error = await failure(findProject(db, actor, "book"));
    expect(error.code).toBe("not_found");
  });

  it("finds any project for an admin", async () => {
    const actor: Actor = { userId: "root", isAdmin: true };
    const found = await findProject(db, actor, "book");
    expect(found.ownerId).toBe("owner");
  });

  it("gives not_found for a key that does not exist", async () => {
    const actor: Actor = { userId: "root", isAdmin: true };
    const error = await failure(findProject(db, actor, "nope"));
    expect(error.code).toBe("not_found");
  });
});
