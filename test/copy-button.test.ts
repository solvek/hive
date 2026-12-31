import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const script = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

class Element {
  classes = new Set<string>();
  classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
  };
  dataset: Record<string, string> = { copy: "https://example.org/mcp", copied: "Copied" };
  previousElementSibling = {};
  nextElementSibling = { textContent: "" };
  closest(selector: string): Element | null {
    return selector === "[data-copy]" ? this : null;
  }
}

/** Runs the client script against a stand-in page and presses the copy button. */
function press(clipboard: { writeText: (text: string) => Promise<void> } | undefined) {
  const listeners = new Map<string, (event: { target: Element }) => void>();
  const selected: unknown[] = [];
  let later = (): void => undefined;
  const button = new Element();
  runInNewContext(script, {
    document: {
      addEventListener: (name: string, run: (event: { target: Element }) => void) => listeners.set(name, run),
      createRange: () => ({ selectNodeContents: (node: unknown) => selected.push(node) }),
    },
    window: {
      Element,
      navigator: { clipboard },
      getSelection: () => ({ removeAllRanges: () => undefined, addRange: () => undefined }),
      setTimeout: (run: () => void) => {
        later = run;
        return 1;
      },
      clearTimeout: () => undefined,
    },
  });
  listeners.get("click")?.({ target: button });
  return { button, selected, restore: () => { later(); } };
}

describe("copy button", () => {
  it("copies the value, shows that it did and then goes back", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const { button, restore } = press({ writeText });
    expect(writeText).toHaveBeenCalledWith("https://example.org/mcp");
    await vi.waitFor(() => {
      expect(button.nextElementSibling.textContent).toBe("Copied");
    });
    expect([...button.classes]).toEqual(["done"]);
    restore();
    expect([...button.classes]).toEqual([]);
    expect(button.nextElementSibling.textContent).toBe("");
  });

  it("selects the value when the browser has no clipboard", () => {
    const { button, selected } = press(undefined);
    expect(selected).toEqual([button.previousElementSibling]);
  });

  it("selects the value when the clipboard refuses", async () => {
    const { button, selected } = press({ writeText: () => Promise.reject(new Error("denied")) });
    await vi.waitFor(() => { expect(selected).toEqual([button.previousElementSibling]); });
  });
});
