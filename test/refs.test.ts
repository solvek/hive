import { describe, expect, it } from "vitest";
import { HiveError } from "../src/core/errors.js";
import { formatRef, isKey, parseRef } from "../src/core/refs.js";

describe("keys", () => {
  it.each(["p", "c1", "myproj", "a1b2c3"])("accepts %j", (key) => {
    expect(isKey(key)).toBe(true);
  });

  it("reads a batch reference as its pages", () => {
    expect(parseRef("p-c-7#12")).toEqual(parseRef("p-c-7"));
  });

  it.each(["", "toolong1", "P", "p-", "a_b", " p"])("rejects %j", (key) => {
    expect(isKey(key)).toBe(false);
  });
});

describe("references", () => {
  it("parses a project", () => {
    expect(parseRef("p")).toEqual({ project: "p" });
  });

  it("parses a chapter", () => {
    expect(parseRef("p-c1")).toEqual({ project: "p", chapter: "c1" });
  });

  it("parses a chapter with page ranges", () => {
    expect(parseRef("myproj-ch3-45-84,108,168-190")).toEqual({
      project: "myproj",
      chapter: "ch3",
      ranges: [
        { from: 45, to: 84 },
        { from: 108, to: 108 },
        { from: 168, to: 190 },
      ],
    });
  });

  it("parses a single page as a range of one", () => {
    expect(parseRef("p-c-7")).toEqual({
      project: "p",
      chapter: "c",
      ranges: [{ from: 7, to: 7 }],
    });
  });

  it.each(["", "toolong1", "P", "p-", "p--3", "p-c-", "p-c-9-3"])("rejects %j as invalid", (text) => {
    let caught: unknown;
    try {
      parseRef(text);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HiveError);
    expect((caught as HiveError).code).toBe("invalid");
  });

  it.each(["p", "p-c1", "p-c-7", "myproj-ch3-45-84,108,168-190"])("formats %j back to the same text", (text) => {
    expect(formatRef(parseRef(text))).toBe(text);
  });
});
