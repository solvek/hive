import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { testDb } from "./helpers/db.js";

const root = fileURLToPath(new URL("..", import.meta.url));

/** What Vercel does on a release: the build command of vercel.json, then server.js under plain Node. */
describe("the production build", () => {
  it("compiles the whole site, and server.js serves a page of it", async () => {
    const db = await testDb("build");
    const url = new URL(z.url().parse(process.env.DATABASE_URL));
    url.searchParams.set("options", "-c search_path=test_build");
    const { buildCommand } = z
      .object({ buildCommand: z.string() })
      .parse(JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")));
    // Vercel does not promise node_modules/.bin on PATH, so the command names a file for node to run.
    const [command, ...args] = buildCommand.split(" ");
    expect(command).toBe("node");
    execFileSync(process.execPath, args, { cwd: root });

    const script = `
      const { default: app } = await import("./server.js");
      const answer = await app.request("http://localhost:8787/login");
      process.stdout.write(String(answer.status));
      process.exit(0);
    `;
    const env = {
      ...process.env,
      DATABASE_URL: url.toString(),
      APP_URL: "http://localhost:8787",
      BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-0123456789",
      CRON_SECRET: "test-cron-secret-that-is-long-enough-0123456789",
    };
    const status = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    await db.close();
    expect(status).toBe("200");
  }, 60_000);
});
