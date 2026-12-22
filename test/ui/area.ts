// What a UI test area is made of, and the steps its checks share. See run.ts for how areas run.

import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { waitFor, Window, type Query } from "./cdp.js";
import type { Snapshot, Workspace } from "./files.js";
import type { Session, StartOptions } from "./vscode.js";

export interface Check {
  name: string;
  run: (t: TestContext) => Promise<void>;
  /** Why it cannot run here; set, it is listed as skipped. */
  skip?: string;
}

export interface Area {
  /** Also the name a filter matches, together with the check's. */
  name: string;
  /** Called before each start: a fresh workspace and whatever else the area needs. */
  open: () => StartOptions | Promise<StartOptions>;
  checks: Check[];
}

export interface TestContext {
  window: Window;
  session: Session;
  files: Workspace;
  /** The workspace as it was when the check started. */
  before: Snapshot;
  ui: Workbench;
}

/**
 * A defect of the extension that a test found. `expected` is the behaviour it should have; `actual`
 * pins down what it does today. While `actual` holds the check passes and is reported as a known bug;
 * once the extension is fixed the check fails, to be turned into a plain assertion.
 */
export async function knownBug(bug: string, actual: () => unknown, expected: () => unknown): Promise<void> {
  try {
    await actual();
  } catch (error) {
    try {
      await expected();
    } catch {
      throw new Error(`Known bug "${bug}": behaves neither as recorded nor as it should.\n${String(error)}`);
    }
    throw new Error(`Known bug "${bug}" is fixed: replace knownBug() by the expected assertion.`);
  }
  knownBugsSeen.getStore()?.push(bug);
}

/** The runner gives each check a list of its own: areas run side by side. */
export const knownBugsSeen = new AsyncLocalStorage<string[]>();

/** The steps of the workbench a user takes: the tree, menus, inputs and dialogs. */
export class Workbench {
  constructor(readonly window: Window) {}

  async showSolutionExplorer(): Promise<void> {
    const shown = await this.window.evaluate<boolean>(
      `return all(document).some((e) => e.matches('.monaco-list[aria-label="Solution Explorer"]') && visible(e));`,
    );
    if (!shown) {
      await this.window.click({ selector: '.activitybar [aria-label^="C# Solution Explorer"]' });
    }
  }

  /**
   * Waits until the tree has stopped changing. Refreshes arrive late (file watchers are debounced),
   * and a command chosen from the menu of a row that has been replaced meanwhile gets no node.
   */
  async settleTree(quiet = 700): Promise<void> {
    await this.window.evaluate(
      `const tree = all(document).find((e) => e.matches('.monaco-list[aria-label="Solution Explorer"]'));
       if (!tree) return;
       return new Promise((resolve) => {
         const done = () => { observer.disconnect(); clearTimeout(timer); clearTimeout(limit); resolve(true); };
         let timer = setTimeout(done, ${quiet});
         const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, ${quiet}); });
         observer.observe(tree, { subtree: true, childList: true, characterData: true });
         const limit = setTimeout(done, 8000);
       });`,
    );
  }

  /**
   * The row of the tree at this path of labels below the solution node (empty: the solution itself),
   * expanding what lies on the way. Returns a query for the row.
   */
  async node(...labels: string[]): Promise<Query> {
    await this.showSolutionExplorer();
    // Looked up anew each time: labels repeat ("Dependencies" under every project), and the tree
    // reuses its row elements for other nodes when it refreshes.
    const find = (path: string[]): string =>
      `const tree = all(document).find((e) => e.matches('.monaco-list[aria-label="Solution Explorer"]') && visible(e));
       if (!tree) return null;
       const rows = [...tree.querySelectorAll(".monaco-list-row")].sort((a, b) => a.dataset.index - b.dataset.index);
       const stack = [];
       return rows.find((row) => {
         stack.length = Number(row.getAttribute("aria-level")) - 1;
         stack.push(norm(row.querySelector(".label-name")?.textContent));
         return stack.slice(1).join("\\n") === ${JSON.stringify(path.join("\n"))};
       }) ?? null;`;
    const state = (path: string[]) =>
      this.window.evaluate<{ expanded: string | null } | null>(
        `const row = (() => { ${find(path)} })(); return row && { expanded: row.getAttribute("aria-expanded") };`,
      );
    const query = (path: string[]): Query => ({ text: `the tree node ${path.join(" > ") || "(solution)"}`, script: find(path) });
    for (let depth = 0; depth <= labels.length; depth++) {
      const path = labels.slice(0, depth);
      const found = await waitFor(`the tree node ${path.join(" > ") || "(solution)"}`, () => state(path));
      if (depth < labels.length && found.expanded === "false") {
        await this.window.click(query(path));
        await waitFor(`${path.join(" > ")} to expand`, async () => (await state(path))?.expanded === "true");
      }
    }
    return query(labels);
  }

  async hasNode(...labels: string[]): Promise<boolean> {
    const parent = labels.slice(0, -1);
    await this.node(...parent);
    try {
      await this.node(...labels);
      return true;
    } catch {
      return false;
    }
  }

  /** Right-clicks the node and picks the entry; with several, the earlier ones are submenus. */
  async menu(node: string[], ...entries: string[]): Promise<void> {
    const entry = (text: string): Query => ({ text, selector: ".monaco-menu .action-label", exact: true });
    const row = await this.node(...node);
    // A tree that refreshes right after the click takes its menu with it; then click again.
    for (let attempt = 1; ; attempt++) {
      try {
        await this.window.click(row, "right");
        await this.window.see(entry(entries[0]), 3000);
        break;
      } catch (error) {
        if (attempt === 3) {
          throw error;
        }
        await this.window.key("Escape");
      }
    }
    for (const label of entries) {
      await this.window.click(entry(label));
    }
  }

  /** Window.command, pressing F1 again when a closing menu or dialog swallowed it. */
  /**
   * Runs a command from the palette. Tried again: something that opens late (a new file, a webview)
   * can take the focus and close the palette under the typing fingers.
   */
  async command(title: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.window.key("F1");
        await this.window.see({ selector: ".quick-input-widget input" }, 3000);
        await this.window.type(title);
        await this.window.see({ text: title, selector: ".quick-input-list .monaco-list-row.focused" }, 3000);
        break;
      } catch (error) {
        if (attempt === 3) {
          throw error;
        }
        await this.window.key("Escape");
      }
    }
    await this.window.key("Enter", { text: false });
  }

  /** Drags a tree row onto another and waits for the question that follows; a drop can get lost. */
  async drag(from: () => Promise<Query>, to: () => Promise<Query>, question: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const target = await to();
      await this.window.drag(await from(), target);
      try {
        await this.window.see({ text: question, selector: ".monaco-dialog-box" }, attempt === 3 ? undefined : 3000);
        return;
      } catch (error) {
        if (attempt === 3) {
          throw error;
        }
      }
    }
  }

  private inputState(): Promise<{ value: string; message: string } | null> {
    return this.window.evaluate(
      `const widget = document.querySelector(".quick-input-widget");
       const input = widget?.querySelector(".quick-input-box input");
       if (!widget || !visible(widget) || !input || !visible(input)) return null;
       return { value: input.value, message: norm(widget.innerText) };`,
    );
  }

  /**
   * Replaces the text of the input box whose prompt, title or placeholder contains `prompt`, and
   * accepts it.
   */
  async input(prompt: string, value: string, accept = true): Promise<void> {
    await waitFor(`the input "${prompt}"`, () =>
      this.window.evaluate<boolean>(
        `const widget = document.querySelector(".quick-input-widget");
         const input = widget?.querySelector(".quick-input-box input");
         if (!widget || !visible(widget) || !input || !visible(input)) return false;
         const shown = norm(widget.innerText + " " + input.placeholder + " " + input.getAttribute("aria-label"));
         if (!shown.includes(${JSON.stringify(prompt)})) return false;
         input.focus(); input.select(); return true;`,
      ),
    );
    if (value === "") {
      await this.window.key("Backspace");
    } else {
      await this.window.type(value);
    }
    await waitFor("the typed text", async () => (await this.inputState())?.value === value);
    if (accept) {
      await this.window.key("Enter", { text: false });
    }
  }

  /** The input box shows this complaint and stays open on Enter. Closes it afterwards. */
  async expectInvalid(message: string): Promise<void> {
    await waitFor(`the message "${message}"`, async () => {
      if ((await this.inputState())?.message.includes(message)) {
        return true;
      }
      // Text that was typed before the extension listened is checked at the next change.
      await this.window.key("End");
      await this.window.type("x");
      await this.window.key("Backspace");
      await new Promise((resolve) => setTimeout(resolve, 200));
      return false;
    });
    await this.window.key("Enter");
    assert.ok((await this.inputState())?.message.includes(message), "the input box did not stay open");
    await this.closeQuickInput();
  }

  async closeQuickInput(): Promise<void> {
    await this.window.key("Escape");
    await waitFor("the quick input to close", () =>
      this.window.evaluate<boolean>(`const w = document.querySelector(".quick-input-widget"); return !w || !visible(w);`),
    );
  }

  async pick(label: string): Promise<void> {
    await this.window.click({ text: label, selector: ".quick-input-list .label-name" });
  }

  /** Answers a modal dialog; `message` must be part of what it says. "Escape" dismisses it. */
  async dialog(message: string, button: string): Promise<void> {
    await this.window.see({ text: message, selector: ".monaco-dialog-box" });
    if (button === "Escape") {
      await this.window.key("Escape");
    } else {
      await this.window.click({ text: button, selector: ".monaco-dialog-box .monaco-button", exact: true });
    }
    await waitFor("the dialog to close", () => this.window.evaluate<boolean>(`return !document.querySelector(".monaco-dialog-box");`));
  }

  /** A notification saying `text`: as a toast or, when that is gone already, in the notification center. */
  async notification(text: string): Promise<void> {
    // By script: messages with paths are longer than what a text query looks at.
    const query: Query = {
      text: `a notification saying "${text}"`,
      script: `return all(document).find((e) => e.matches(".notification-list-item-message") && visible(e) && norm(e.textContent).includes(${JSON.stringify(text)}));`,
    };
    try {
      await this.window.see(query, 5000);
    } catch {
      await this.command("Notifications: Show Notifications");
      await this.window.see(query);
    }
  }

  /** Saves and closes every editor and panel and removes notifications, between two checks. */
  async reset(): Promise<void> {
    await this.window.key("Escape");
    await this.window.key("Escape");
    await waitFor("menus and inputs to close", () =>
      this.window.evaluate<boolean>(`return !all(document).some((e) => e.matches(".monaco-menu, .quick-input-widget") && visible(e));`),
    );
    for (const command of ["File: Save All", "View: Close All Editors", "Notifications: Clear All Notifications"]) {
      await this.command(command);
    }
    await waitFor("the editors to close", () => this.window.evaluate<boolean>(`return !all(document).some((e) => e.matches(".tabs-container .tab") && visible(e));`), 5000);
  }
}

/**
 * A check that deletes: not where the deleted files would end up in a developer's own Trash, which is
 * on Windows, and on macOS without the background copy that redirects it (CSE_IT_SHOW=1).
 */
export const trashSkip =
  !process.env.CI && (process.platform === "win32" || (process.platform === "darwin" && process.env.CSE_IT_SHOW === "1"))
    ? "deleting would fill your Trash"
    : undefined;

/** `dotnet sln <solution> list`: what .NET itself reads from a solution file; throws when it cannot. */
export function dotnetProjects(solution: string): string[] {
  const output = execFileSync("dotnet", ["sln", solution, "list"], { encoding: "utf8", stdio: "pipe", env: { ...process.env, DOTNET_CLI_UI_LANGUAGE: "en" } });
  return output
    .split(/\r?\n/)
    .filter((line) => /proj$/.test(line.trim()))
    .map((line) => line.trim().split("\\").join("/"))
    .sort();
}
