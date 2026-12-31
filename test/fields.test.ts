import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const web = fileURLToPath(new URL("../src/web", import.meta.url));

/** Every form of the site that has a field the visitor types into, with the file it is in. */
function typedForms(): { file: string; form: string }[] {
  return readdirSync(web, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) =>
      (readFileSync(join(web, file), "utf8").match(/<form[\s\S]*?<\/form>/g) ?? [])
        .filter((form) => /<input(?![^>]*type="hidden")/.test(form))
        .map((form) => ({ file, form })),
    );
}

describe("forms with typed fields", () => {
  it("all lay their fields out the same way, with the fields class", () => {
    const forms = typedForms();
    expect(forms.length).toBeGreaterThanOrEqual(3);
    for (const { file, form } of forms) {
      expect(form.slice(0, form.indexOf("\n")), file).toContain('class="fields"');
    }
  });
});
