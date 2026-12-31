import { describe, expect, it } from "vitest";
import { pickLang } from "../src/web/i18n/lang.js";

describe("interface language", () => {
  it("a valid cookie beats the Accept-Language header", () => {
    expect(pickLang("pl", "uk;q=1, en;q=0.9")).toBe("pl");
  });

  it("picks the supported language with the highest q", () => {
    expect(pickLang(undefined, "ru, uk;q=0.8, en;q=0.5")).toBe("uk");
  });

  it("treats uk-UA as uk", () => {
    expect(pickLang(undefined, "uk-UA,en;q=0.5")).toBe("uk");
  });

  it("falls back to en for an unsupported language", () => {
    expect(pickLang(undefined, "de")).toBe("en");
  });

  it("falls back to en when both inputs are missing", () => {
    expect(pickLang(undefined, undefined)).toBe("en");
  });

  it("ignores an unknown cookie value", () => {
    expect(pickLang("xx", undefined)).toBe("en");
    expect(pickLang("xx", "pl")).toBe("pl");
  });

  it("ignores a language with q=0", () => {
    expect(pickLang(undefined, "uk;q=0, en;q=0.1")).toBe("en");
  });

  it("ignores a q value that is not a number", () => {
    expect(pickLang(undefined, "pl;q=abc, uk;q=0.2")).toBe("uk");
  });

  it("keeps the header order when q values are equal", () => {
    expect(pickLang(undefined, "pl, uk")).toBe("pl");
  });
});
