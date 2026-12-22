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
    const list: Query = { selector: '.monaco-list[aria-label="Solution Explorer"]' };
    if (!(await this.window.shows(list))) {
      // A second click would hide the view again: click() only repeats one that did not arrive.
      await this.window.click({ selector: '.activitybar [aria-label^="C# Solution Explorer"]' });
      await this.window.see(list);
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
    const find = `const tree = all(document).find((e) => e.matches('.monaco-list[aria-label="Solution Explorer"]') && visible(e));
       if (!tree) return null;
       const rows = [...tree.querySelectorAll(".monaco-list-row")].sort((a, b) => a.dataset.index - b.dataset.index);
       const stack = [];
       return rows.find((row) => {
         stack.length = Number(row.getAttribute("aria-level")) - 1;
         stack.push(norm(row.querySelector(".label-name")?.textContent));
         return stack.slice(1).join("\\n") === args[0];
       }) ?? null;`;
    const state = (path: string[]) =>
      this.window.evaluate<{ expanded: string | null } | null>(
        `const row = ((args) => { ${find} })(args); return row && { expanded: row.getAttribute("aria-expanded") };`,
        path.join("\n"),
      );
    const query = (path: string[]): Query => ({ text: `the tree node ${path.join(" > ") || "(solution)"}`, script: find, args: [path.join("\n")] });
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
    // A command chosen while the tree reloads does nothing: a check that just wrote files waits.
    await this.settleTree();
    const row = await this.node(...node);
    // A tree that refreshes takes its menu with it, before or after it is shown. As long as the last
    // entry was not clicked, nothing has happened and it starts over.
    for (let attempt = 1; ; attempt++) {
      try {
        await this.window.click(row, "right");
        for (const label of entries) {
          await this.window.click(entry(label), "left", 5000);
        }
        break;
      } catch (error) {
        if (attempt === 4) {
          throw error;
        }
        await this.window.key("Escape");
      }
    }
    // A menu that is still open has ignored the click.
    const last = entry(entries[entries.length - 1]);
    for (let attempt = 1; attempt < 4; attempt++) {
      try {
        await waitFor("the menu to close", async () => !(await this.window.shows(last)), 3000);
        return;
      } catch {
        await this.window.click(last);
      }
    }
  }

  /** See Window.command. */
  async command(title: string): Promise<void> {
    await this.window.command(title);
  }

  /** Drags a tree row onto another and waits for the question that follows; a drop can get lost. */
  async drag(from: () => Promise<Query>, to: () => Promise<Query>, question: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const target = await to();
      const dropped = await this.window.drag(await from(), target);
      if (dropped || attempt === 3) {
        await this.window.see({ text: question, selector: ".monaco-dialog-box" });
        return;
      }
    }
  }

  private inputState(): Promise<{ value: string; title: string; message: string } | null> {
    return this.window.evaluate(
      `const widget = document.querySelector(".quick-input-widget");
       const input = widget?.querySelector(".quick-input-box input");
       if (!widget || !visible(widget) || !input || !visible(input)) return null;
       const title = norm(widget.querySelector(".quick-input-title")?.textContent) + "|" + input.placeholder;
       return { value: input.value, title, message: norm(widget.innerText) };`,
    );
  }

  /**
   * Types the value into the input box whose prompt, title, placeholder or button contains `prompt`,
   * and again until the box holds exactly that. A box that is still loading (the file dialog) puts its
   * own text in, so it is typed into only once it has stopped changing.
   */
  private async typeInto(prompt: string, value: string): Promise<void> {
    await waitFor(`the input "${prompt}" to read "${value}"`, async () => {
      const ready = await this.window.evaluate<boolean>(
        `const state = () => {
           const widget = document.querySelector(".quick-input-widget");
           const input = widget?.querySelector(".quick-input-box input");
           if (!widget || !visible(widget) || !input || !visible(input) || widget.querySelector(".quick-input-progress.active:not(.done)")) return null;
           const shown = norm(widget.innerText + " " + input.placeholder + " " + input.getAttribute("aria-label"));
           return shown.includes(args[0]) ? { input, shown: shown + input.value } : null;
         };
         const before = state();
         if (!before) return false;
         return new Promise((resolve) => setTimeout(() => {
           const after = state();
           if (after?.shown !== before.shown) return resolve(false);
           after.input.focus(); after.input.select(); resolve(true);
         }, 400));`,
        prompt,
      );
      if (!ready) {
        return false;
      }
      if (value === "") {
        await this.window.key("Backspace");
      } else {
        await this.window.type(value);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
      return (await this.inputState())?.value === value;
    });
  }

  /** Replaces the text of the input box (see typeInto) and accepts it. */
  async input(prompt: string, value: string, accept = true): Promise<void> {
    await this.typeInto(prompt, value);
    if (!accept) {
      return;
    }
    for (let attempt = 1; ; attempt++) {
      const title = (await this.inputState())?.title;
      await this.window.press({ selector: ".quick-input-widget .quick-input-box input" }, "Enter", { text: false });
      try {
        await waitFor("the input to be accepted", async () => (await this.inputState())?.title !== title, 3000);
        return;
      } catch {
        // The file dialog says this when Enter came before it had read the typed path: nothing was chosen.
        if (attempt === 3 || !(await this.inputState())?.message.includes("Please select a file.")) {
          return;
        }
        await this.typeInto(prompt, value);
      }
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
    await this.window.press({ selector: ".quick-input-widget .quick-input-box input" }, "Enter");
    assert.ok((await this.inputState())?.message.includes(message), "the input box did not stay open");
    await this.closeQuickInput();
  }

  async closeQuickInput(): Promise<void> {
    await this.window.press({ selector: ".quick-input-widget" }, "Escape");
    await waitFor("the quick input to close", async () => !(await this.window.shows({ selector: ".quick-input-widget" })));
  }

  /** Accepts a quick pick in which several entries can be ticked. */
  async accept(): Promise<void> {
    await this.window.press({ selector: ".quick-input-widget" }, "Enter", { text: false });
    await waitFor("the quick input to close", async () => !(await this.window.shows({ selector: ".quick-input-widget" })));
  }

  /** Clicks an entry of a quick pick and waits until that has changed the pick, or closed it. */
  async pick(label: string): Promise<void> {
    const entry: Query = { text: label, selector: ".quick-input-list .label-name" };
    const state = () =>
      this.window.evaluate<string>(
        `const widget = document.querySelector(".quick-input-widget");
         if (!widget || !visible(widget)) return "";
         return [widget.querySelector(".quick-input-title")?.textContent, widget.querySelector("input")?.placeholder,
           widget.querySelectorAll(".checked, [aria-checked=true], input:checked").length,
           ...[...widget.querySelectorAll(".quick-input-list .label-name")].map((e) => e.textContent)].join("|");`,
      );
    await this.window.see(entry);
    const before = await state();
    await this.window.click(entry);
    await waitFor(`picking ${label} to take effect`, async () => (await state()) !== before);
  }

  /** Answers a modal dialog; `message` must be part of what it says. "Escape" dismisses it. */
  async dialog(message: string, button: string): Promise<void> {
    await this.window.see({ text: message, selector: ".monaco-dialog-box" });
    if (button === "Escape") {
      await this.window.press({ selector: ".monaco-dialog-box" }, "Escape");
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
      script: `return all(document).find((e) => e.matches(".notification-list-item-message") && visible(e) && norm(e.textContent).includes(args[0]));`,
      args: [text],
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
    await waitFor("menus and inputs to close", async () => {
      const open = await this.window.evaluate<boolean>(`return all(document).some((e) => e.matches(".monaco-menu, .quick-input-widget") && visible(e));`);
      if (open) {
        await this.window.key("Escape");
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return !open;
    });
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
