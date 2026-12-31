import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { Layout, NAV_PATHS } from "../src/web/components/layout.js";
import type { View } from "../src/web/contract.js";
import { LANGS } from "../src/web/i18n/lang.js";
import { layoutWords } from "../src/web/i18n/layout.js";

const member: View = {
  lang: "en",
  theme: "dark",
  actor: { userId: "user-1", isAdmin: false, email: "member@example.test" },
};
const admin: View = {
  lang: "en",
  theme: "dark",
  actor: { userId: "user-2", isAdmin: true, email: "admin@example.test" },
};

async function render(view: View, title = "Projects", crumbs?: { label: string; href: string }[]) {
  const app = new Hono();
  app.get("/", (c) =>
    c.html(Layout(crumbs === undefined ? { view, title, children: "Body text" } : { view, title, crumbs, children: "Body text" })),
  );
  const response = await app.request("/");
  return response.text();
}

describe("layout", () => {
  it("renders the title, the crumbs and the theme attribute", async () => {
    const html = await render(member, "Garden", [
      { label: "Projects", href: "/projects" },
      { label: "Garden", href: "/projects/gdn" },
    ]);
    expect(html).toContain("<title>Garden · Hive</title>");
    expect(html).toContain('<h1>Garden</h1>');
    expect(html).toContain('<a href="/projects">Projects</a>');
    expect(html).toContain('<a href="/projects/gdn" aria-current="page">Garden</a>');
    expect(html).toContain('<html lang="en" data-theme="dark">');
    expect(html).toContain("Body text");
  });

  it("shows the users link only to the admin", async () => {
    expect(await render(member)).not.toContain(`href="${NAV_PATHS.users}"`);
    expect(await render(admin)).toContain(`href="${NAV_PATHS.users}"`);
  });

  it("shows no account links to a visitor who is not signed in", async () => {
    const visitor: View = { lang: "en", theme: "auto" };
    const html = await render(visitor);
    expect(html).not.toContain(`href="${NAV_PATHS.account}"`);
    expect(html).not.toContain(`action="${NAV_PATHS.signOut}"`);
    expect(html).toContain('data-theme="auto"');
  });

  it("renders the words of each language", async () => {
    for (const lang of LANGS) {
      const words = layoutWords[lang];
      const html = await render({ ...admin, lang });
      expect(html).toContain(`<html lang="${lang}"`);
      expect(html).toContain(words.projects);
      expect(html).toContain(words.account);
      expect(html).toContain(words.users);
      expect(html).toContain(words.signOut);
      expect(html).toContain(words.theme);
    }
  });

  it("uses no letters that only Russian uses in Ukrainian words", () => {
    for (const value of Object.values(layoutWords.uk)) {
      expect(value).not.toMatch(/[ёъыэЁЪЫЭ]/);
    }
  });
});

describe("document type", () => {
  it("starts the page with a doctype, so browsers do not use quirks mode", async () => {
    expect(await render(member)).toMatch(/^<!doctype html><html /i);
  });
});
