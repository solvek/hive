import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { ConfirmButton } from "../src/web/components/confirm-button.js";
import type { View } from "../src/web/contract.js";

const view: View = { lang: "en", theme: "light" };

async function render(question: string): Promise<string> {
  const app = new Hono();
  app.get("/", (c) =>
    c.html(ConfirmButton({ view, action: "/projects/gdn/delete", label: "Delete", question })),
  );
  const response = await app.request("/");
  return response.text();
}

describe("confirm button", () => {
  it("is a POST form to the action with the question in data-confirm", async () => {
    const html = await render("Delete the project?");
    expect(html).toContain('<form method="post" action="/projects/gdn/delete" data-confirm="Delete the project?">');
    expect(html).toContain('<button type="submit">Delete</button>');
  });

  it("escapes quotes in the question", async () => {
    const html = await render('Delete "Garden"?');
    expect(html).toContain('data-confirm="Delete &quot;Garden&quot;?"');
  });
});
