import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Counts } from "../src/core/types.js";
import { ProgressBar, ProgressBlock } from "../src/web/components/progress-block.js";
import type { View } from "../src/web/contract.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { progressWords } from "../src/web/i18n/progress.js";
import { cells } from "./helpers/html.js";

async function render(counts: Counts, lang: Lang = "en") {
  const view: View = { lang, theme: "auto" };
  const app = new Hono();
  app.get("/", async (c) => c.html(`${String(await ProgressBar({ view, counts }))}${String(await ProgressBlock({ view, counts }))}`));
  const response = await app.request("/");
  return response.text();
}

const sample: Counts = {
  total: 10,
  busy: 3,
  byStatus: [
    { name: "todo", pages: 2, final: false },
    { name: "review", pages: 3, final: false },
    { name: "done", pages: 5, final: true },
  ],
};

describe("progress block", () => {
  it("shows the numbers for a sample", async () => {
    const html = await render(sample);
    const text = cells(html);
    expect(text).toContain("Total pages | 10 |");
    expect(text).toContain("In work | 3 | 30%");
    expect(text).toContain("Completed | 5 | 50%");
    expect(text).toContain("Status | Pages | %");
    expect(text).toContain("todo | 2 | 20%");
    expect(text).toContain("review | 3 | 30%");
    expect(text).toContain("done | 5 | 50%");
    expect(html).toContain('<progress value="50" max="100"');
  });

  it("does not break when the total is 0", async () => {
    const html = await render({ total: 0, busy: 0, byStatus: [] });
    expect(cells(html)).toContain("Total pages | 0 |");
    expect(cells(html)).toContain("In work | 0 | 0%");
    expect(html).toContain('<progress value="0" max="100"');
    expect(cells(html).at(-1)).toBe("Status | Pages | %");
  });

  it("labels the block in every language", async () => {
    for (const lang of LANGS) {
      const words = progressWords[lang];
      const html = await render(sample, lang);
      expect(html).toContain(words.heading);
      expect(html).toContain(words.total);
      expect(html).toContain(words.busy);
      expect(html).toContain(words.completed);
      expect(html).toContain(words.byStatus);
      expect(html).toContain(words.bar);
    }
  });

  it("uses no letters that only Russian uses in Ukrainian words", () => {
    for (const value of Object.values(progressWords.uk)) {
      expect(value).not.toMatch(/[ёъыэЁЪЫЭ]/);
    }
  });
});
