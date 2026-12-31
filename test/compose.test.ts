import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const compose = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8");
/** The app service is the last one in the file. */
const app = compose.slice(compose.indexOf("\n  app:"));

function environment(): Record<string, string> {
  const lines = app.matchAll(/^ {6}([A-Z_]+): (.+)$/gm);
  return Object.fromEntries([...lines].map((line) => [line[1] ?? "", line[2] ?? ""]));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("docker compose up", () => {
  it("gives the site every variable it needs to start", async () => {
    for (const [name, value] of Object.entries(environment())) vi.stubEnv(name, value);
    // Loading the entry point validates the environment; no connection is made.
    const site = await import("../src/index.js");
    expect(site.default.routes.length).toBeGreaterThan(0);
    expect(z.email().safeParse(environment().ADMIN_EMAIL).success).toBe(true);
  });

  it("prepares the database and the first admin before the server starts", () => {
    expect(app).toMatch(/command: .*pnpm migrate && .*scripts\/bootstrap\.ts && pnpm dev/);
  });
});
