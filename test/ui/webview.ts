// Operating the controls of the extension's webviews: the element is found by a script, which is
// given the panel's document as `doc`, and marked with data-uitest.

import { waitFor, Window } from "./cdp.js";

export class Webview {
  constructor(private readonly window: Window) {}

  /** Runs `body` in the shown webviews (`doc` is the panel's document, `args` the values) and returns the first answer. */
  async evaluate<T>(body: string, ...args: unknown[]): Promise<T | undefined> {
    return (await this.window.evaluateInWebviews<T>(body, ...args))[0];
  }

  /** Waits for the element `body` returns, marks it as `name` and returns a selector for it. */
  async mark(name: string, body: string, ...args: unknown[]): Promise<string> {
    await waitFor(`the webview element ${name}`, () =>
      this.evaluate<boolean>(
        `const [name, ...values] = args;
         const e = ((args) => { ${body} })(values); if (!e) return null;
         doc.querySelectorAll("[data-uitest]").forEach((other) => other.dataset.uitest === name && other.removeAttribute("data-uitest"));
         e.setAttribute("data-uitest", name); e.scrollIntoView({ block: "nearest" }); return true;`,
        name,
        ...args,
      ),
    );
    return `[data-uitest="${name}"]`;
  }

  /**
   * Clicks the element `body` returns. It is found anew each time: these panels rebuild their content
   * whenever an answer of the extension arrives, and a click on a replaced element is repeated.
   */
  async click(name: string, body: string, ...args: unknown[]): Promise<void> {
    await this.window.clickOn(`the webview element ${name}`, async (arrival) =>
      this.window.finder({ selector: await this.mark(name, body, ...args) })(arrival),
    );
  }

  /** The button (or link) with this label, once it is enabled. */
  async button(label: string, within = "doc"): Promise<void> {
    await this.click(
      "button",
      `return [...(${within})?.querySelectorAll("button, a, summary") ?? []].find((b) => norm(b.textContent) === args[0] && !b.disabled && visible(b));`,
      label,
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
      return this.evaluate<boolean>(`${field} if (!e || e.value !== args[0]) return null; e.blur(); return true;`, value);
    }, 40_000);
  }

  /**
   * Chooses an option of a <select>. Its list is a native popup that cannot be operated in a window
   * in the background, so the value is set and the change event sent.
   */
  async select(name: string, body: string, value: string): Promise<void> {
    // Found and changed in one step, so that a panel that is rebuilt cannot take the element in between.
    await waitFor(`the option ${value} of ${name}`, () =>
      this.evaluate<boolean>(
        `const e = (() => { ${body} })();
         if (!e || e.disabled || ![...e.options].some((o) => o.value === args[0])) return null;
         e.value = args[0]; e.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true })); return true;`,
        value,
      ),
    );
  }

  async see(text: string, timeout = 60_000): Promise<void> {
    await waitFor(`"${text}" in a webview`, async () => (await this.window.text()).webviews.some((shown) => shown.includes(text)), timeout);
  }
}
