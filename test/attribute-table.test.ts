import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Attrs } from "../src/core/types.js";
import { AttributeTable } from "../src/web/components/attribute-table.js";
import type { View } from "../src/web/contract.js";
import { attributeWords } from "../src/web/i18n/attributes.js";

const view: View = { lang: "en", theme: "light" };

async function render(attrs: Attrs): Promise<string> {
  const app = new Hono();
  app.get("/", (c) => c.html(AttributeTable({ view, attrs })));
  const response = await app.request("/");
  return response.text();
}

describe("attribute table", () => {
  it("escapes a script in a value", async () => {
    const html = await render({ note: "<script>alert(1)</script>" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("does not make a javascript: value a link", async () => {
    const html = await render({ link: "javascript:alert(1)" });
    expect(html).not.toContain("<a ");
    expect(html).toContain("javascript:alert(1)");
  });

  it("turns a whole-word URL inside text into a link", async () => {
    const html = await render({ note: "see https://example.test/page for details" });
    expect(html).toContain('<a href="https://example.test/page" rel="noopener noreferrer">https://example.test/page</a>');
    expect(html).toContain("see ");
    expect(html).toContain(" for details");
  });

  it("collapses a value longer than 200 characters and keeps the button beside it", async () => {
    const html = await render({ text: "x".repeat(201) });
    expect(html).toContain("data-expandable");
    expect(html).toContain("data-expand");
    expect(html).toContain('aria-expanded="false"');
  });

  it("does not collapse a value of exactly 200 characters", async () => {
    const html = await render({ text: "x".repeat(200) });
    expect(html).not.toContain("data-expand");
  });

  it("shows the attributes sorted by name", async () => {
    const html = await render({ beta: "2", alpha: "1" });
    expect(html.indexOf(">alpha<")).toBeGreaterThan(-1);
    expect(html.indexOf(">alpha<")).toBeLessThan(html.indexOf(">beta<"));
  });

  it("shows a short note for empty attributes", async () => {
    const html = await render({});
    expect(html).toContain(attributeWords.en.empty);
    expect(html).not.toContain("<table");
  });

  it("shows a note for a value that was not asked for", async () => {
    const html = await render({ size: null });
    expect(html).toContain(attributeWords.en.notAsked);
  });
});

describe("long values in the attribute table", () => {
  // Cells of other tables never wrap; here a long value must, or collapsing it would do nothing.
  it("wraps them", async () => {
    const css = readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
    const html = await render({ a: "b" });
    expect(html).toContain('<table class="attributes">');
    expect(css).toMatch(/main table\.attributes td \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;/);
  });
});
