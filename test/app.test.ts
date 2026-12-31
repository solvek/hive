import { describe, expect, it } from "vitest";
import app from "../src/index.js";

describe("app", () => {
  it("answers on the root", async () => {
    const response = await app.request("/");
    expect(await response.text()).toBe("Hive");
  });
});
