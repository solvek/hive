import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("worker", () => {
  it("answers on the root", async () => {
    const response = await exports.default.fetch("https://hive.test/");
    expect(await response.text()).toBe("Hive");
  });
});
