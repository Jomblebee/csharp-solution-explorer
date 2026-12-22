// A small Chrome DevTools Protocol client for a running VS Code window: finds elements in the
// workbench and in webviews by visible text or selector and operates them with real input events.
// Needs the global WebSocket of Node 22 or newer.

import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";

const TIMEOUT_MS = 15_000;

/** CSE_UI_SLOW=6: the workbench and the webviews run on a sixth of the CPU, to find input that gets lost on slow machines. */
const SLOW = Number(process.env.CSE_UI_SLOW) || 1;

/** What to look for: visible text (or aria-label), a CSS selector, or that text within the selector. */
export interface Query {
  text?: string;
  selector?: string;
  /** Only the whole text counts, not a part of a longer one. */
  exact?: boolean;
  /**
   * The body of a function that returns the element, run on every look: for what text and selector
   * cannot name, such as a tree row by its path. Workbench only; it sees PAGE_HELPERS and `args`.
   */
  script?: string;
  args?: unknown[];
}

/** An element to operate on: where it is, and the page or webview it is in. */
interface Located {
  point: Point;
  connection: Connection;
}

/** The event that shows that input reached an element. */
type Arrival = "mouseup" | "mousedown" | "keydown" | "drop";

interface Target {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

export interface Point {
  x: number;
  y: number;
}

// Page code is kept as strings: the project compiles without the DOM types.
const PAGE_HELPERS = `
  const norm = (s) => (s || "").replace(/\\u2026/g, "...").replace(/\\s+/g, " ").trim();
  const all = (root) => [...root.querySelectorAll("*")].flatMap((e) => (e.shadowRoot ? [e, ...all(e.shadowRoot)] : [e]));
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && e.ownerDocument.defaultView.getComputedStyle(e).visibility !== "hidden";
  };
  // Exact matches win over partial ones; among those, the innermost (shortest) element.
  const find = (doc, { text, selector, exact }) => {
    const found = (selector ? all(doc).filter((e) => e.matches(selector)).flatMap((e) => (text ? [e, ...all(e)] : [e])) : all(doc)).filter(visible);
    if (!text) return found[0];
    const wanted = norm(text);
    const labels = (e) => [norm(e.textContent), norm(e.getAttribute("aria-label")), norm(e.value)];
    const best = (test) => found.filter((e) => labels(e).some(test)).sort((a, b) => all(a).length - all(b).length)[0];
    return best((l) => l === wanted) ?? (exact ? undefined : best((l) => l.length < 200 && l.includes(wanted)));
  };
  const center = (e) => {
    e.scrollIntoView({ block: "nearest" });
    const r = e.getBoundingClientRect();
    return { x: r.x + Math.min(r.width / 2, 200), y: r.y + r.height / 2 };
  };
  // Notes whether the next event of this type reaches the element (see Window.arrived).
  const arm = (e, type) => {
    const seen = (globalThis.__uitest = { hit: false });
    const view = e.ownerDocument.defaultView;
    const listener = (event) => {
      const path = event.composedPath();
      if (path.includes(e) || (view.getComputedStyle(e).pointerEvents === "none" && path[0].contains(e))) {
        seen.hit = true;
        view.removeEventListener(type, listener, true);
      }
    };
    view.addEventListener(type, listener, true);
  };
  const visibleText = (doc) => [doc.body, ...all(doc).filter((e) => e.shadowRoot).flatMap((e) => [...e.shadowRoot.children])]
    .map((e) => e.innerText || "").filter(Boolean).join("\\n");
`;

// What happens in the window, for the report of a failed check: input, focus, and menus, quick inputs
// and dialogs as they appear and go.
const TRACE = `
  if (globalThis.__trace) { globalThis.__trace.length = 0; return 1; }
  const log = (globalThis.__trace = []);
  const add = (text) => { log.push(new Date().toISOString().slice(11, 23) + " " + text); if (log.length > 600) log.shift(); };
  const name = (e) => {
    while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
    if (!e?.tagName) return "window";
    const label = (e.getAttribute("aria-label") || e.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 50);
    return e.tagName.toLowerCase() + "." + String(e.className).split(" ").slice(0, 2).join(".") + (label ? ' "' + label + '"' : "");
  };
  for (const type of ["mousedown", "mouseup", "contextmenu", "keydown", "focusin", "focusout", "focus", "blur"]) {
    addEventListener(type, (event) => add(type + " " + (event.key ? event.key + " " : "") + name(event.composedPath()[0])), true);
  }
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (...options) {
    add("focus() " + name(this) + " from " + new Error().stack.split("\\n").slice(2, 7).map((l) => l.trim().replace(/\\(?[^ ]*\\//, "(")).join(" < "));
    return focus.apply(this, options);
  };
  const shown = (e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== "hidden";
  let before = "";
  setInterval(() => {
    const roots = [document, ...[...document.querySelectorAll(".shadow-root-host")].map((h) => h.shadowRoot).filter(Boolean)];
    const find = (selector) => roots.flatMap((r) => [...r.querySelectorAll(selector)]).filter(shown);
    const quick = find(".quick-input-widget")[0];
    const state = [
      "menus=" + find(".monaco-menu").length,
      "quickinput=" + (quick ? JSON.stringify((quick.querySelector(".quick-input-title")?.textContent ?? "") + "|" + (quick.querySelector("input")?.placeholder ?? "")) : "no"),
      "dialog=" + find(".monaco-dialog-box").length,
      "focus=" + name(document.activeElement) + (document.hasFocus() ? "" : " (window unfocused)"),
    ].join(" ");
    if (state !== before) add("STATE " + (before = state));
  }, 20);
  let tree;
  const observer = new MutationObserver((changes) => add("tree changed (" + changes.length + ")"));
  setInterval(() => {
    const list = document.querySelector('.monaco-list[aria-label="Solution Explorer"] .monaco-list-rows');
    if (list && list !== tree) observer.observe((tree = list), { childList: true, subtree: true, characterData: true });
  }, 200);
  return 1;
`;

const SPECIAL_KEYS: Record<string, number> = {
  Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, Space: 32, Home: 36, End: 35, PageUp: 33, PageDown: 34,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 112 + i])),
};

class Connection {
  private nextId = 0;
  private readonly pending = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();

  /** Called for the events of a method, e.g. a drag Chromium hands over (see Window.drag). */
  readonly listeners = new Map<string, (params: unknown) => void>();

  private constructor(private readonly ws: WebSocket) {
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      const listener = this.listeners.get(String(message.method));
      if (typeof listener === "function") {
        listener(message.params);
      }
      const answer = this.pending.get(Number(message.id));
      if (typeof answer === "function") {
        this.pending.delete(Number(message.id));
        answer(message);
      }
    };
  }

  static async open(url: string): Promise<Connection> {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error(`Cannot connect to ${url}`));
    });
    return new Connection(ws);
  }

  send<T>(method: string, params: object = {}): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No answer to ${method}`)), TIMEOUT_MS);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) {
          reject(new Error(`${method}: ${message.error.message}`));
        } else {
          resolve(message.result as T);
        }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Runs `body` as a function in the page; the values are passed to it as `args`, not written into it. */
  async evaluate<T>(body: string, args: unknown[] = []): Promise<T> {
    const global = await this.send<{ result: { objectId: string } }>("Runtime.evaluate", { expression: "globalThis", objectGroup: "uitest" });
    const response = await this.send<{ result: { value: T }; exceptionDetails?: { exception?: { description?: string } } }>(
      "Runtime.callFunctionOn",
      {
        objectId: global.result.objectId,
        functionDeclaration: `function (...args) { ${PAGE_HELPERS} ${body} }`,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
        awaitPromise: true,
      },
    );
    await this.send("Runtime.releaseObjectGroup", { objectGroup: "uitest" });
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description ?? "Evaluation failed");
    }
    return response.result.value;
  }

  async slowDown(): Promise<this> {
    if (SLOW > 1) {
      await this.send("Emulation.setCPUThrottlingRate", { rate: SLOW });
    }
    return this;
  }

  close(): void {
    this.ws.close();
  }
}

/** Polls until `probe` returns something truthy; the error names what was waited for. */
export async function waitFor<T>(what: string, probe: () => Promise<T>, timeout = TIMEOUT_MS): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  let lastError = "";
  for (;;) {
    try {
      const value = await probe();
      if (value) {
        return value as NonNullable<T>;
      }
    } catch (error) {
      // A webview can disappear between listing and asking it.
      lastError = ` (last error: ${error instanceof Error ? error.message : String(error)})`;
    }
    if (Date.now() > end) {
      throw new Error(`Timed out after ${timeout / 1000}s waiting for ${what}${lastError}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const describe = ({ text, selector, script }: Query): string =>
  script !== undefined ? (text ?? "the element") : [text === undefined ? "" : `text "${text}"`, selector === undefined ? "" : `selector "${selector}"`].filter(Boolean).join(" in ");

export class Window {
  private readonly webviews = new Map<string, Connection>();

  private constructor(private readonly port: number, private readonly page: Connection) {}

  static async connect(port: number): Promise<Window> {
    const target = await waitFor("the workbench window", async () =>
      (await Window.targets(port)).find((t) => t.type === "page" && t.url.includes("workbench")),
    );
    const page = await (await Connection.open(target.webSocketDebuggerUrl)).slowDown();
    // The windows of a run share the screen, and one that starts or is clicked takes the focus from the
    // others. VS Code then closes their quick inputs and menus. Each page is told it keeps the focus;
    // focus that moves within a window still does what it does for a user.
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return new Window(port, page);
  }

  /** Forgets the events so far; from now on they are noted (see TRACE). */
  async startTrace(): Promise<void> {
    await this.page.evaluate(TRACE);
  }

  /** The events since startTrace(), oldest first. */
  trace(): Promise<string[]> {
    return this.page.evaluate<string[]>("return globalThis.__trace ?? [];");
  }

  private static async targets(port: number): Promise<Target[]> {
    return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[];
  }

  /**
   * Runs `body` in every shown webview, with `doc` being the document the extension rendered, `offset`
   * its position in the window and `args` the values.
   */
  private async inWebviews<T>(body: string, args: unknown[] = []): Promise<{ value: T; connection: Connection }[]> {
    const results: { value: T; connection: Connection }[] = [];
    for (const target of await Window.targets(this.port)) {
      if (target.type !== "iframe" || !target.url.startsWith("vscode-webview:")) {
        continue;
      }
      const offset = await this.page.evaluate<Point | null>(
        `const frame = all(document).find((e) => e.tagName === "IFRAME" && e.src === args[0]);
         if (!frame || !visible(frame)) return null;
         const r = frame.getBoundingClientRect(); return { x: r.x, y: r.y };`,
        [target.url],
      );
      if (!offset) {
        continue;
      }
      let connection = this.webviews.get(target.id);
      if (!connection) {
        connection = await (await Connection.open(target.webSocketDebuggerUrl)).slowDown();
        this.webviews.set(target.id, connection);
      }
      const value = await connection.evaluate<T | null>(
        `const inner = document.getElementById("active-frame");
         const doc = inner?.contentDocument;
         if (!doc?.body) return null;
         const origin = inner.getBoundingClientRect();
         const [frame, ...values] = args;
         const offset = { x: origin.x + frame.x, y: origin.y + frame.y };
         return ((args) => { ${body} })(values);`,
        [offset, ...args],
      );
      if (value !== null && value !== undefined) {
        results.push({ value, connection });
      }
    }
    return results;
  }

  /** Runs `body` in the workbench page; it sees `args`, `find`, `all`, `visible` and `norm` (PAGE_HELPERS). */
  evaluate<T>(body: string, ...args: unknown[]): Promise<T> {
    return this.page.evaluate<T>(body, args);
  }

  /** Runs `body` in every shown webview (see inWebviews) and returns the results that are not null. */
  async evaluateInWebviews<T>(body: string, ...args: unknown[]): Promise<T[]> {
    return (await this.inWebviews<T>(body, args)).map((result) => result.value);
  }

  /** Where the element is now. With `arrival`, also notes whether the next such event reaches it. */
  private async locate(query: Query, arrival?: Arrival): Promise<Located | undefined> {
    // Without a size it is not laid out (a row's buttons without the hover): its center would be the
    // corner of the window.
    const found = `if (!e || !visible(e)) return null; if (args[1]) arm(e, args[1]);`;
    if (query.script) {
      const point = await this.page.evaluate<Point | null>(
        `const e = ((args) => { ${query.script} })(args[0]); ${found} return center(e);`,
        [query.args ?? [], arrival ?? null],
      );
      return point ? { point, connection: this.page } : undefined;
    }
    const args = [query, arrival ?? null];
    const point = await this.page.evaluate<Point | null>(`const e = find(document, args[0]); ${found} return center(e);`, args);
    if (point) {
      return { point, connection: this.page };
    }
    const [inner] = await this.inWebviews<Point>(
      `const e = find(doc, args[0]); ${found} const p = center(e); return { x: p.x + offset.x, y: p.y + offset.y };`,
      args,
    );
    return inner && { point: inner.value, connection: inner.connection };
  }

  /** Waits until the element is visible, in the workbench or in a webview. */
  async see(query: Query, timeout?: number): Promise<Point> {
    return (await waitFor(describe(query), () => this.locate(query), timeout)).point;
  }

  /** Whether the element is visible now. */
  async shows(query: Query): Promise<boolean> {
    return (await this.locate(query)) !== undefined;
  }

  /** The visible text of the workbench and of every shown webview. */
  async text(): Promise<{ workbench: string; webviews: string[] }> {
    return {
      workbench: await this.page.evaluate<string>("return visibleText(document);"),
      webviews: await this.evaluateInWebviews<string>("return visibleText(doc);"),
    };
  }

  /**
   * The element once it has stayed in place for a moment: things still move while they appear, and
   * VS Code's context menus ignore a click in their first 100 ms.
   */
  private async settled(what: string, find: (arrival?: Arrival) => Promise<Located | undefined>, arrival?: Arrival, timeout?: number): Promise<Located> {
    return waitFor(
      `${what} to stay in place`,
      async () => {
        const before = await find();
        await pause(150);
        const after = before && (await find(arrival));
        return after && after.point.x === before.point.x && after.point.y === before.point.y ? after : undefined;
      },
      timeout,
    );
  }

  /** False only when the input that `locate` was told to expect demonstrably did not reach the element. */
  private async arrived(target: Located): Promise<boolean> {
    // A webview runs in a process of its own and can get the event a moment later.
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        if ((await target.connection.evaluate<boolean | null>("return globalThis.__uitest?.hit ?? null;")) !== false) {
          return true;
        }
      } catch {
        return true; // The page is gone: what it got is unknown, so nothing is repeated.
      }
      await pause(100);
    }
    return false;
  }

  private mouse(type: string, point: Point, button = "none"): Promise<unknown> {
    return this.page.send("Input.dispatchMouseEvent", { type, ...point, button, clickCount: type === "mouseMoved" ? 0 : 1 });
  }

  async hover(query: Query): Promise<void> {
    await this.mouse("mouseMoved", await this.see(query));
  }

  /** Clicks the element, again as long as the click did not reach it. */
  async click(query: Query, button: "left" | "right" = "left", timeout?: number): Promise<void> {
    await this.clickOn(describe(query), (arrival) => this.locate(query, arrival), button, timeout);
  }

  /** click() for an element the caller finds itself, such as one in a panel that is being rebuilt. */
  async clickOn(
    what: string,
    find: (arrival?: Arrival) => Promise<Located | undefined>,
    button: "left" | "right" = "left",
    timeout?: number,
  ): Promise<void> {
    for (let attempt = 1; attempt <= 5; attempt++) {
      // A context menu opens when the button goes down, and may then cover the element.
      const target = await this.settled(what, find, button === "left" ? "mouseup" : "mousedown", timeout);
      await this.mouse("mouseMoved", target.point);
      await this.mouse("mousePressed", target.point, button);
      await this.mouse("mouseReleased", target.point, button);
      if (await this.arrived(target)) {
        return;
      }
    }
    throw new Error(`The click on ${what} never arrived`);
  }

  /** locate() for an element given by a query, for clickOn(). */
  finder(query: Query): (arrival?: Arrival) => Promise<Located | undefined> {
    return (arrival) => this.locate(query, arrival);
  }

  /**
   * Presses a key in the element, again as long as it did not reach it. Stops when the element is
   * gone. See key().
   */
  async press(query: Query, combo: string, options?: { text?: boolean }): Promise<void> {
    await this.see(query);
    for (let attempt = 1; attempt <= 5; attempt++) {
      const target = await this.locate(query, "keydown");
      if (!target) {
        return;
      }
      await this.key(combo, options);
      if (await this.arrived(target)) {
        return;
      }
      // Without the focus the key went elsewhere.
      await this.page.evaluate(`const e = ((args) => { ${query.script ?? "return find(document, args[0]);"} })(args); e?.focus(); return 1;`, query.script ? (query.args ?? []) : [query]);
    }
    throw new Error(`${combo} never arrived at ${describe(query)}`);
  }

  /**
   * Drags one element onto another. Chromium would hand a drag to the system, which a window in the
   * background cannot do, so it is intercepted and replayed as drag events. False when the drop did
   * not reach the target, so nothing was moved.
   */
  async drag(from: Query, to: Query): Promise<boolean> {
    const start = (await this.settled(describe(from), this.finder(from))).point;
    await this.page.send("Input.setInterceptDrags", { enabled: true });
    let data: unknown;
    this.page.listeners.set("Input.dragIntercepted", (params) => (data = (params as { data: unknown }).data));
    let end = start;
    try {
      await this.mouse("mouseMoved", start);
      await this.mouse("mousePressed", start, "left");
      end = await this.see(to);
      // Far enough that it counts as a drag and not as a click.
      for (const point of [{ x: start.x + 10, y: start.y + 10 }, end]) {
        await this.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point, button: "left", buttons: 1 });
      }
      try {
        await waitFor("the drag to start", async () => data, 5000);
      } catch {
        return false;
      }
      const target = await this.locate(to, "drop");
      if (!target) {
        return false;
      }
      for (const type of ["dragEnter", "dragOver", "drop"]) {
        await this.page.send("Input.dispatchDragEvent", { type, ...end, data });
      }
      return await this.arrived(target);
    } finally {
      await this.mouse("mouseReleased", end, "left");
      this.page.listeners.delete("Input.dragIntercepted");
      await this.page.send("Input.setInterceptDrags", { enabled: false });
    }
  }

  /** Renders the window at this size, whatever the real one is, so long lists are on screen. */
  async resize(width: number, height: number): Promise<void> {
    await this.page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  }

  async type(text: string): Promise<void> {
    await this.page.send("Input.insertText", { text });
  }

  /**
   * Presses e.g. "Escape", "F1" or "Cmd+Shift+P"; "Mod" is Cmd on macOS and Ctrl elsewhere. `text`
   * false: Enter only as a key, so it cannot end up as a new line in an editor it opens.
   */
  async key(combo: string, { text = true } = {}): Promise<void> {
    const parts = combo.split("+");
    const name = parts.pop() ?? "";
    const bits: Record<string, number> = { Alt: 1, Ctrl: 2, Cmd: 4, Shift: 8, Mod: process.platform === "darwin" ? 4 : 2 };
    if (parts.some((part) => !(part in bits)) || (name.length !== 1 && !(name in SPECIAL_KEYS))) {
      throw new Error(`Unknown key combination "${combo}"`);
    }
    const modifiers = parts.reduce((sum, part) => sum | bits[part], 0);
    const code = name.length > 1 ? name : /\d/.test(name) ? `Digit${name}` : `Key${name.toUpperCase()}`;
    const windowsVirtualKeyCode = SPECIAL_KEYS[name] ?? name.toUpperCase().charCodeAt(0);
    const event = { key: name === "Space" ? " " : name, code, modifiers, windowsVirtualKeyCode };
    await this.page.send("Input.dispatchKeyEvent", { type: name === "Enter" && !text ? "rawKeyDown" : "keyDown", ...event, ...(name === "Enter" && text ? { text: "\r" } : {}) });
    await this.page.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }

  /**
   * Runs a command through the command palette, by (part of) its title. Typed again when something
   * that opens late (a new file, a webview) takes the focus and closes the palette.
   */
  async command(title: string): Promise<void> {
    const row: Query = { text: title, selector: ".quick-input-list .monaco-list-row.focused" };
    for (let attempt = 1; ; attempt++) {
      try {
        await this.key("F1");
        await this.see({ selector: ".quick-input-widget input" }, 3000);
        await this.type(title);
        await this.see(row, 3000);
        break;
      } catch (error) {
        if (attempt === 3) {
          throw error;
        }
        await this.key("Escape");
      }
    }
    await this.press({ selector: ".quick-input-widget input" }, "Enter", { text: false });
  }

  /** Saves a PNG whose pixels are the coordinates the mouse events use. */
  async screenshot(file: string): Promise<void> {
    const { cssVisualViewport: view } = await this.page.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>(
      "Page.getLayoutMetrics",
    );
    const scale = 1 / (await this.page.evaluate<number>("return devicePixelRatio;"));
    const { data } = await this.page.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      clip: { x: 0, y: 0, width: view.clientWidth, height: view.clientHeight, scale },
    });
    mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    writeFileSync(file, Buffer.from(data, "base64"));
  }

  close(): void {
    this.page.close();
    this.webviews.forEach((connection) => connection.close());
  }
}
