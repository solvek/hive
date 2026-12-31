import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import type { Actor, Ref } from "../src/core/types.js";
import type { ProjectDefinition } from "../src/services/contract.js";
import { defineProject } from "../src/services/define.js";
import { getAttrs, setAttrs } from "../src/services/attrs.js";
import { listPages } from "../src/services/pages.js";
import { type TestDb, testDb } from "./helpers/db.js";
import { addUser } from "./helpers/user.js";

const owner: Actor = { userId: "owner", isAdmin: false };
const stranger: Actor = { userId: "stranger", isAdmin: false };
const admin: Actor = { userId: "root", isAdmin: true };

let db: TestDb;

beforeAll(async () => {
  db = await testDb("attrs");
  await addUser(db, "owner");
  await addUser(db, "stranger");
  await addUser(db, "root", true);
});

afterAll(async () => {
  await db.close();
});

function book(project: string): ProjectDefinition {
  return {
    project,
    name: "The Book",
    statuses: ["todo", "done"],
    chapters: [
      { key: "ch1", pages: 3 },
      { key: "ch2", pages: 2 },
    ],
  };
}

/** A fresh project per test, so that the tests share one database without seeing each other's data. */
async function project(key: string): Promise<void> {
  await defineProject(db, owner, book(key));
}

async function failure(promise: Promise<unknown>): Promise<HiveError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HiveError) return error;
    throw error;
  }
  throw new Error("expected a HiveError");
}

async function countAttributes(key: string): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `select count(*)::int as n from attributes a join projects p on p.id = a.project_id where p.key = $1`,
    [key],
  );
  return rows[0]?.n ?? -1;
}

describe("project attributes", () => {
  it("writes, overwrites and deletes", async () => {
    await project("pa");
    const ref: Ref = { project: "pa" };

    await setAttrs(db, owner, ref, { genre: "novel", lang: "uk" });
    expect(await getAttrs(db, owner, ref, "*")).toEqual({ genre: "novel", lang: "uk" });

    await setAttrs(db, owner, ref, { genre: "essay" });
    expect(await getAttrs(db, owner, ref, "*")).toEqual({ genre: "essay", lang: "uk" });

    await setAttrs(db, owner, ref, { lang: null });
    expect(await getAttrs(db, owner, ref, "*")).toEqual({ genre: "essay" });
  });

  it("keeps project attributes apart from chapter and page attributes", async () => {
    await project("pb");
    await setAttrs(db, owner, { project: "pb" }, { genre: "novel" });
    await setAttrs(db, owner, { project: "pb", chapter: "ch1" }, { genre: "poem" });

    expect(await getAttrs(db, owner, { project: "pb" }, "*")).toEqual({ genre: "novel" });
    expect(await getAttrs(db, owner, { project: "pb", chapter: "ch1" }, "*")).toEqual({
      genre: "poem",
    });
  });
});

describe("chapter attributes", () => {
  it("writes, overwrites and deletes on one chapter only", async () => {
    await project("ca");
    const ch1: Ref = { project: "ca", chapter: "ch1" };
    const ch2: Ref = { project: "ca", chapter: "ch2" };

    await setAttrs(db, owner, ch1, { source: "scan" });
    expect(await getAttrs(db, owner, ch1, "*")).toEqual({ source: "scan" });
    expect(await getAttrs(db, owner, ch2, "*")).toEqual({});

    await setAttrs(db, owner, ch1, { source: "retype" });
    expect(await getAttrs(db, owner, ch1, "*")).toEqual({ source: "retype" });

    await setAttrs(db, owner, ch1, { source: null });
    expect(await getAttrs(db, owner, ch1, "*")).toEqual({});
  });
});

describe("page attributes", () => {
  it("writes, overwrites and deletes on one page", async () => {
    await project("pc");
    const page2: Ref = { project: "pc", chapter: "ch1", ranges: [{ from: 2, to: 2 }] };

    await setAttrs(db, owner, page2, { note: "a" });
    expect(await getAttrs(db, owner, page2, "*")).toEqual({ note: "a" });

    await setAttrs(db, owner, page2, { note: "b" });
    expect(await getAttrs(db, owner, page2, "*")).toEqual({ note: "b" });

    await setAttrs(db, owner, page2, { note: null });
    expect(await getAttrs(db, owner, page2, "*")).toEqual({});
  });

  it("writes every page of a ranges ref", async () => {
    await project("pd");
    const pages: Ref = {
      project: "pd",
      chapter: "ch1",
      ranges: [
        { from: 1, to: 2 },
        { from: 3, to: 3 },
      ],
    };

    await setAttrs(db, owner, pages, { lang: "uk" });

    for (const n of [1, 2, 3]) {
      const one: Ref = { project: "pd", chapter: "ch1", ranges: [{ from: n, to: n }] };
      expect(await getAttrs(db, owner, one, "*")).toEqual({ lang: "uk" });
    }
    expect(await getAttrs(db, owner, { project: "pd", chapter: "ch2" }, "*")).toEqual({});
  });

  it("rejects a read of a ranges ref that holds more than one page", async () => {
    await project("pe");
    const two: Ref = { project: "pe", chapter: "ch1", ranges: [{ from: 1, to: 2 }] };

    const error = await failure(getAttrs(db, owner, two, "*"));
    expect(error.code).toBe("invalid");
  });

  it("rejects a write of more than 5000 pages", async () => {
    await project("pf");
    const many: Ref = { project: "pf", chapter: "ch1", ranges: [{ from: 1, to: 5001 }] };

    const error = await failure(setAttrs(db, owner, many, { lang: "uk" }));
    expect(error.code).toBe("invalid");
    expect(await countAttributes("pf")).toBe(0);
  });
});

describe("reading names", () => {
  it("returns the names with null for ?", async () => {
    await project("na");
    const ref: Ref = { project: "na" };
    await setAttrs(db, owner, ref, { genre: "novel", lang: "uk" });

    expect(await getAttrs(db, owner, ref, "?")).toEqual({ genre: null, lang: null });
  });

  it("returns only the listed names, with their values", async () => {
    await project("nb");
    const ref: Ref = { project: "nb" };
    await setAttrs(db, owner, ref, { genre: "novel", lang: "uk" });

    expect(await getAttrs(db, owner, ref, ["lang", "missing"])).toEqual({ lang: "uk" });
  });

  it("returns nothing for none", async () => {
    await project("nc");
    const ref: Ref = { project: "nc" };
    await setAttrs(db, owner, ref, { genre: "novel" });

    expect(await getAttrs(db, owner, ref, "none")).toEqual({});
  });

  it("deletes a name that is not set without an error", async () => {
    await project("nd");
    await setAttrs(db, owner, { project: "nd" }, { missing: null });

    expect(await getAttrs(db, owner, { project: "nd" }, "*")).toEqual({});
  });
});

describe("not found", () => {
  it("answers not_found for an unknown chapter, on read and on write", async () => {
    await project("ua");
    const unknown: Ref = { project: "ua", chapter: "zz" };

    expect((await failure(getAttrs(db, owner, unknown, "*"))).code).toBe("not_found");
    expect((await failure(setAttrs(db, owner, unknown, { lang: "uk" }))).code).toBe("not_found");
  });

  it("answers not_found for an unknown page and writes none of the pages", async () => {
    await project("ub");
    const partlyUnknown: Ref = { project: "ub", chapter: "ch1", ranges: [{ from: 2, to: 4 }] };

    const error = await failure(setAttrs(db, owner, partlyUnknown, { lang: "uk" }));
    expect(error.code).toBe("not_found");
    expect(await countAttributes("ub")).toBe(0);

    const unknownPage: Ref = { project: "ub", chapter: "ch1", ranges: [{ from: 9, to: 9 }] };
    expect((await failure(getAttrs(db, owner, unknownPage, "*"))).code).toBe("not_found");
  });

  it("answers not_found to a stranger, and lets an admin in", async () => {
    await project("uc");
    await setAttrs(db, owner, { project: "uc" }, { genre: "novel" });

    expect((await failure(getAttrs(db, stranger, { project: "uc" }, "*"))).code).toBe("not_found");
    expect(await getAttrs(db, admin, { project: "uc" }, "*")).toEqual({ genre: "novel" });
  });
});

describe("page attributes in listPages", () => {
  it("returns the attributes each page asks for, and none when the query asks for none", async () => {
    await project("lp");
    await setAttrs(db, owner, { project: "lp", chapter: "ch1", ranges: [{ from: 1, to: 1 }] }, {
      note: "a",
    });
    await setAttrs(db, owner, { project: "lp", chapter: "ch1", ranges: [{ from: 2, to: 2 }] }, {
      note: "b",
      lang: "uk",
    });
    const ref: Ref = { project: "lp", chapter: "ch1" };

    const all = await listPages(db, owner, { ref, attrs: "*" });
    expect(all.map((page) => page.attrs)).toEqual([{ note: "a" }, { lang: "uk", note: "b" }, {}]);

    const names = await listPages(db, owner, { ref, attrs: "?" });
    expect(names[1]?.attrs).toEqual({ lang: null, note: null });

    const listed = await listPages(db, owner, { ref, attrs: ["note"] });
    expect(listed[1]?.attrs).toEqual({ note: "b" });

    const none = await listPages(db, owner, { ref });
    expect(none.every((page) => page.attrs === undefined)).toBe(true);
  });
});

describe("names", () => {
  it("accepts names of 1 to 200 characters and rejects the others", async () => {
    await project("nm");
    const ref: Ref = { project: "nm" };

    await setAttrs(db, owner, ref, { ["a".repeat(200)]: "ok" });
    expect((await failure(setAttrs(db, owner, ref, { "": "x" }))).code).toBe("invalid");
    expect((await failure(setAttrs(db, owner, ref, { ["a".repeat(201)]: "x" }))).code).toBe(
      "invalid",
    );
    expect((await failure(getAttrs(db, owner, ref, [""]))).code).toBe("invalid");
  });
});

describe("limits on values", () => {
  it("accepts a value of 10000 characters and refuses a longer one", async () => {
    await project("vv");
    const ref: Ref = { project: "vv" };

    await setAttrs(db, owner, ref, { long: "x".repeat(10000) });
    expect((await failure(setAttrs(db, owner, ref, { long: "x".repeat(10001) }))).code).toBe(
      "invalid",
    );
    expect(await getAttrs(db, owner, ref, ["long"])).toEqual({ long: "x".repeat(10000) });
  });

  it("accepts 50 names in one call and refuses 51, storing none of them", async () => {
    await project("vn");
    const ref: Ref = { project: "vn" };
    const names = (count: number): Record<string, string> =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`n${String(i)}`, "v"]));

    await setAttrs(db, owner, ref, names(50));
    expect(Object.keys(await getAttrs(db, owner, ref, "*"))).toHaveLength(50);

    expect((await failure(setAttrs(db, owner, ref, names(51)))).code).toBe("invalid");
    expect(await countAttributes("vn")).toBe(50);
  });

  it("refuses a write whose pages times total value length is above 5000000", async () => {
    await defineProject(db, owner, {
      project: "vol",
      name: "Volume",
      statuses: ["todo"],
      chapters: [{ key: "big", pages: 5000 }],
    });
    const all: Ref = { project: "vol", chapter: "big", ranges: [{ from: 1, to: 5000 }] };

    await setAttrs(db, owner, all, { note: "x".repeat(1000) });
    expect(await countAttributes("vol")).toBe(5000);

    expect((await failure(setAttrs(db, owner, all, { note: "x".repeat(1001) }))).code).toBe(
      "invalid",
    );
    expect(await getAttrs(db, owner, { project: "vol", chapter: "big", ranges: [{ from: 5000, to: 5000 }] }, "*")).toEqual({
      note: "x".repeat(1000),
    });

    await setAttrs(db, owner, all, { a: "x".repeat(500), b: "x".repeat(500) });
    expect(
      (await failure(setAttrs(db, owner, all, { a: "x".repeat(500), b: "x".repeat(501) }))).code,
    ).toBe("invalid");
  });

  it("refuses a NUL character in a name or a value", async () => {
    await project("vz");
    const ref: Ref = { project: "vz" };

    expect((await failure(setAttrs(db, owner, ref, { "a\u0000b": "x" }))).code).toBe("invalid");
    expect((await failure(setAttrs(db, owner, ref, { ab: "x\u0000" }))).code).toBe("invalid");
    expect((await failure(getAttrs(db, owner, ref, ["a\u0000"]))).code).toBe("invalid");
    expect(await countAttributes("vz")).toBe(0);
  });

  it("refuses an attribute named __proto__", async () => {
    await project("vp");
    const ref: Ref = { project: "vp" };

    expect((await failure(setAttrs(db, owner, ref, { ["__proto__"]: "x" }))).code).toBe("invalid");
    expect((await failure(getAttrs(db, owner, ref, ["__proto__"]))).code).toBe("invalid");
    expect(await countAttributes("vp")).toBe(0);
  });
});
