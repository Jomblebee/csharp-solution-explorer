// Operating the controls of the extension's webviews: the element is found by a script, which is
// given the panel's document as `doc`, and marked with data-uitest.

import { waitFor, Window, type Point } from "./cdp.js";

export class Webview {
  constructor(private readonly window: Window) {}

  /** Runs `body` in the shown webviews (`doc` is the panel's document) and returns the first answer. */
  async evaluate<T>(body: string): Promise<T | undefined> {
    return (await this.window.evaluateInWebviews<T>(body))[0];
  }

  /** Waits for the element `body` returns, marks it as `name` and returns a selector for it. */
  async mark(name: string, body: string): Promise<string> {
    await waitFor(`the webview element ${name}`, () =>
      this.evaluate<boolean>(
        `const e = (() => { ${body} })(); if (!e) return null;
         doc.querySelectorAll('[data-uitest="${name}"]').forEach((other) => other.removeAttribute("data-uitest"));
         e.setAttribute("data-uitest", "${name}"); e.scrollIntoView({ block: "nearest" }); return true;`,
      ),
    );
    return `[data-uitest="${name}"]`;
  }

  /**
   * Clicks the element `body` returns, once it has stayed in place for a moment. It is found anew
   * each time: these panels rebuild their content whenever an answer of the extension arrives.
   */
  async click(name: string, body: string): Promise<void> {
    const find = async (): Promise<Point | undefined> => {
      await this.mark(name, body);
      return this.evaluate<Point>(
        `const e = doc.querySelector('[data-uitest="${name}"]');
         if (!e || e.getBoundingClientRect().width === 0) return null;
         const p = center(e); return { x: p.x + offset.x, y: p.y + offset.y };`,
      );
    };
    const point = await waitFor(`the webview element ${name} to stay in place`, async () => {
      const first = await find();
      await new Promise((resolve) => setTimeout(resolve, 150));
      const second = await find();
      return first && second && first.x === second.x && first.y === second.y ? second : undefined;
    });
    await this.window.clickAt(point);
  }

  /** The button (or link) with this label, once it is enabled. */
  async button(label: string, within = "doc"): Promise<void> {
    await this.click(
      "button",
      `return [...(${within})?.querySelectorAll("button, a, summary") ?? []].find((b) => norm(b.textContent) === ${JSON.stringify(label)} && !b.disabled && visible(b));`,
    );
  }

  /** Replaces the text of a field as typing does, and leaves it (which commits it in these panels). */
  async fill(name: string, body: string, value: string, prepare: () => Promise<void> = async () => {}): Promise<void> {
    const field = `const e = doc.querySelector('[data-uitest="${name}"]');`;
    // Retried: a panel that is re-evaluating after the previous write can take the focus away.
    await waitFor(`${name} to read ${value}`, async () => {
      await prepare();
      await this.click(name, body);
      if (!(await this.evaluate<boolean>(`${field} if (!e || e.disabled) return null; e.focus(); e.select(); return doc.activeElement === e || null;`))) {
        return false;
      }
      if (value === "") {
        await this.window.key("Backspace");
      } else {
        await this.window.type(value);
      }
      return this.evaluate<boolean>(`${field} if (!e || e.value !== ${JSON.stringify(value)}) return null; e.blur(); return true;`);
    }, 40_000);
  }

  /**
   * Chooses an option of a <select>. Its list is a native popup that cannot be operated in a window
   * in the background, so the value is set and the change event sent.
   */
  async select(name: string, body: string, value: string): Promise<void> {
    const selector = await this.mark(name, body);
    await waitFor(`the option ${value} of ${name}`, () =>
      this.evaluate<boolean>(
        `const e = doc.querySelector(${JSON.stringify(selector)});
         if (!e || e.disabled || ![...e.options].some((o) => o.value === ${JSON.stringify(value)})) return null;
         e.value = ${JSON.stringify(value)}; e.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true })); return true;`,
      ),
    );
  }

  async see(text: string, timeout = 60_000): Promise<void> {
    await waitFor(`"${text}" in a webview`, async () => (await this.window.text()).webviews.some((shown) => shown.includes(text)), timeout);
  }
}
