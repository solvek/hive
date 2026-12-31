import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const script = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

class Element {
  closest(): null {
    return null;
  }
}
class HTMLFormElement extends Element {
  requestSubmit = vi.fn();
}
class HTMLSelectElement extends Element {
  dataset: Record<string, string> = { submit: "1" };
  value = "1";
  form = new HTMLFormElement();
}
interface Event {
  target: Element;
  key?: string;
  preventDefault?: () => void;
}

/** Runs the client script against a stand-in page with one select that sends its form. */
function page() {
  const listeners = new Map<string, ((event: Event) => void)[]>();
  runInNewContext(script, {
    document: {
      addEventListener: (name: string, run: (event: Event) => void) =>
        listeners.set(name, [...(listeners.get(name) ?? []), run]),
    },
    window: { Element, HTMLFormElement, HTMLSelectElement },
  });
  const select = new HTMLSelectElement();
  const fire = (name: string, key?: string) => {
    const preventDefault = vi.fn();
    const event: Event = { target: select, preventDefault };
    if (key !== undefined) event.key = key;
    for (const run of listeners.get(name) ?? []) run(event);
    return preventDefault;
  };
  const choose = (value: string) => {
    select.value = value;
    fire("change");
  };
  return { select, fire, choose, sent: select.form.requestSubmit };
}

describe("a select that sends its form", () => {
  it("sends on a choice made with the pointer, once", () => {
    const { fire, choose, sent } = page();
    fire("pointerdown");
    choose("2");
    fire("focusout");
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("does not send while arrows move through the values", () => {
    const { fire, choose, sent } = page();
    fire("keydown", "ArrowDown");
    choose("2");
    fire("keydown", "ArrowDown");
    choose("0");
    expect(sent).not.toHaveBeenCalled();
    const preventDefault = fire("keydown", "Enter");
    expect(sent).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalled();
  });

  it("sends a value picked with the keyboard when the field is left", () => {
    const { fire, choose, sent } = page();
    fire("keydown", "ArrowDown");
    choose("2");
    fire("keydown", "Tab");
    fire("focusout");
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("puts the saved value back on Escape", () => {
    const { select, fire, choose, sent } = page();
    fire("keydown", "ArrowDown");
    choose("2");
    fire("keydown", "Escape");
    fire("focusout");
    expect(select.value).toBe("1");
    expect(sent).not.toHaveBeenCalled();
  });

  it("leaves Enter alone when nothing changed, so it can open the list", () => {
    const { fire, sent } = page();
    expect(fire("keydown", "Enter")).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
  });
});
