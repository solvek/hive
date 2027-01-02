import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { SLOTS } from "../src/core/trend.js";
import type { Trend } from "../src/core/types.js";
import { TrendChart } from "../src/web/components/trend-chart.js";
import type { View } from "../src/web/contract.js";
import type { Lang } from "../src/web/i18n/dictionary.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { progressWords } from "../src/web/i18n/progress.js";
import { trendWords } from "../src/web/i18n/trend.js";

async function render(trend: Trend, lang: Lang = "en"): Promise<string> {
  const view: View = { lang, theme: "auto" };
  const app = new Hono();
  app.get("/", async (c) => c.html(String(await TrendChart({ view, trend }))));
  return (await app.request("/")).text();
}

const statuses = [
  { name: "todo", final: false },
  { name: "checked", final: true },
  { name: "done", final: true },
];

/** Nothing for the first 44 half hours, then 10 pages move to the end. */
const trend: Trend = {
  end: new Date("2030-01-02T12:00:00Z"),
  statuses,
  points: [...new Array<null>(SLOTS - 4).fill(null), [20, 0, 0], [20, 0, 0], [12, 3, 5], [10, 4, 6]],
};

/** One chart per choice, in the order of the choices. */
const charts = (html: string): string[] => html.split("<figure").slice(1);
const choices = (html: string): string[] =>
  [...html.matchAll(/<input type="radio"[^>]*\/?>\s*<span>(.*?)<\/span>/g)].map((match) => match[1] ?? "");

describe("trend chart", () => {
  it("offers completed first, then every status, and shows completed", async () => {
    const html = await render(trend);
    expect(choices(html)).toEqual(["Completed", "todo", "checked", "done"]);
    expect(html.match(/<input[^>]*checked=""/g)).toHaveLength(1);
    expect(html).toMatch(/<input[^>]*checked=""[^>]*>\s*<span>Completed/);
    expect(charts(html)).toHaveLength(4);
  });

  it("adds up the final statuses for completed, and scales to the values of the day", async () => {
    const completed = charts(await render(trend))[0] ?? "";
    // Values 0, 0, 8, 10: the lowest at 96 of 100, the highest at 4.
    expect(completed).toContain('d="M44 96H45H46V22.4H47V4H48"');
    expect(completed).toContain('<span class="trend-max">10</span>');
    expect(completed).toContain('<span class="trend-min">0</span>');
  });

  it("draws each status by its own range", async () => {
    const todo = charts(await render(trend))[1] ?? "";
    expect(todo).toContain('<span class="trend-max">20</span>');
    expect(todo).toContain('<span class="trend-min">10</span>');
    expect(todo).toContain('d="M44 4H45H46V77.6H47V96H48"');
  });

  it("draws a value that never changes as a line in the middle, with one label", async () => {
    const points = new Array<number[]>(SLOTS).fill([7, 0, 0]);
    const todo = charts(await render({ ...trend, points }))[1] ?? "";
    expect(todo).toContain('d="M0 50H1H2');
    expect(todo).toContain('<span class="trend-flat">7</span>');
    expect(todo).not.toContain("trend-max");
  });

  it("names the value and the time of each recorded half hour", async () => {
    const completed = charts(await render(trend))[0] ?? "";
    expect(completed.match(/class="trend-slot[ "]/g)).toHaveLength(SLOTS);
    expect(completed.match(/class="trend-tip"/g)).toHaveLength(4);
    // The newest half hour starts at 12:00 UTC, which is 14:00 in Kyiv in winter.
    expect(completed).toContain("12:30–13:00: 0");
    expect(completed).toContain("13:30–14:00: 8");
    expect(completed).toContain("14:00–14:30: 10");
    expect(completed).toContain('aria-label="Completed: 10"');
  });

  it("marks the time axis with the time in Kyiv, in winter and in summer", async () => {
    const axis = async (end: string): Promise<string[]> => {
      const html = await render({ ...trend, end: new Date(end) });
      const x = /<div class="trend-x"[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? "";
      return [...x.matchAll(/<span>(.*?)<\/span>/g)].map((match) => match[1] ?? "");
    };
    expect(await axis("2030-01-02T12:00:00Z")).toEqual(["14:30", "02:30", "14:30"]);
    expect(await axis("2030-07-02T20:30:00Z")).toEqual(["00:00", "12:00", "00:00"]);
  });

  it("says that there is no data instead of an empty chart", async () => {
    const html = await render({ ...trend, points: new Array<null>(SLOTS).fill(null) });
    expect(html).toContain(trendWords.en.none);
    expect(charts(html)).toHaveLength(0);
  });

  it("speaks every language", async () => {
    for (const lang of LANGS) {
      const html = await render(trend, lang);
      expect(html).toContain(trendWords[lang].heading);
      expect(choices(html)[0]).toBe(progressWords[lang].completed);
    }
  });

  it("escapes status names", async () => {
    const html = await render({ ...trend, statuses: [{ name: "<b>", final: false }, ...statuses.slice(1)] });
    expect(html).not.toContain("<b>");
  });
});
