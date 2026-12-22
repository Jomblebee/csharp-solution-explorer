// A small Chrome DevTools Protocol client for a running VS Code window: finds elements in the
// workbench and in webviews by visible text or selector and operates them with real input events.
// Needs the global WebSocket of Node 22 or newer.

import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";

const TIMEOUT_MS = 15_000;

/** What to look for: visible text (or aria-label), a CSS selector, or that text within the selector. */
export interface Query {
  text?: string;
  selector?: string;
  /** Only the whole text counts, not a part of a longer one. */
  exact?: boolean;
  /**
   * The body of a function that returns the element, run on every look: for what text and selector
   * cannot name, such as a tree row by its path. Workbench only; it sees PAGE_HELPERS.
   */
  script?: string;
}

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
  const visibleText = (doc) => [doc.body, ...all(doc).filter((e) => e.shadowRoot).flatMap((e) => [...e.shadowRoot.children])]
    .map((e) => e.innerText || "").filter(Boolean).join("\\n");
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
      this.listeners.get(message.method)?.(message.params);
      this.pending.get(message.id)?.(message);
      this.pending.delete(message.id);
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

  async evaluate<T>(body: string): Promise<T> {
    const response = await this.send<{ result: { value: T }; exceptionDetails?: { exception?: { description?: string } } }>(
      "Runtime.evaluate",
      { expression: `(() => { ${PAGE_HELPERS} ${body} })()`, returnByValue: true, awaitPromise: true },
    );
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description ?? "Evaluation failed");
    }
    return response.result.value;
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

const describe = ({ text, selector, script }: Query): string =>
  script !== undefined ? (text ?? "the element") : [text === undefined ? "" : `text "${text}"`, selector === undefined ? "" : `selector "${selector}"`].filter(Boolean).join(" in ");

export class Window {
  private readonly webviews = new Map<string, Connection>();

  private constructor(private readonly port: number, private readonly page: Connection) {}

  static async connect(port: number): Promise<Window> {
    const target = await waitFor("the workbench window", async () =>
      (await Window.targets(port)).find((t) => t.type === "page" && t.url.includes("workbench")),
    );
    return new Window(port, await Connection.open(target.webSocketDebuggerUrl));
  }

  private static async targets(port: number): Promise<Target[]> {
    return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[];
  }

  /**
   * Runs `body` in every shown webview, with `doc` being the document the extension rendered and
   * `offset` its position in the window.
   */
  private async inWebviews<T>(body: string): Promise<T[]> {
    const results: T[] = [];
    for (const target of await Window.targets(this.port)) {
      if (target.type !== "iframe" || !target.url.startsWith("vscode-webview:")) {
        continue;
      }
      const offset = await this.page.evaluate<Point | null>(
        `const frame = all(document).find((e) => e.tagName === "IFRAME" && e.src === ${JSON.stringify(target.url)});
         if (!frame || !visible(frame)) return null;
         const r = frame.getBoundingClientRect(); return { x: r.x, y: r.y };`,
      );
      if (!offset) {
        continue;
      }
      let connection = this.webviews.get(target.id);
      if (!connection) {
        connection = await Connection.open(target.webSocketDebuggerUrl);
        this.webviews.set(target.id, connection);
      }
      const result = await connection.evaluate<T | null>(
        `const inner = document.getElementById("active-frame");
         const doc = inner?.contentDocument;
         if (!doc?.body) return null;
         const origin = inner.getBoundingClientRect();
         const offset = { x: origin.x + ${offset.x}, y: origin.y + ${offset.y} };
         ${body}`,
      );
      if (result !== null && result !== undefined) {
        results.push(result);
      }
    }
    return results;
  }

  /** Runs `body` in the workbench page; it sees `find`, `all`, `visible` and `norm` (PAGE_HELPERS). */
  evaluate<T>(body: string): Promise<T> {
    return this.page.evaluate<T>(body);
  }

  /** Runs `body` in every shown webview (see inWebviews) and returns the results that are not null. */
  evaluateInWebviews<T>(body: string): Promise<T[]> {
    return this.inWebviews<T>(body);
  }

  private async locate(query: Query): Promise<Point | undefined> {
    const args = JSON.stringify(query);
    if (query.script) {
      const point = await this.page.evaluate<Point | null>(`const e = (() => { ${query.script} })(); return e ? center(e) : null;`);
      return point ?? undefined;
    }
    return (
      (await this.page.evaluate<Point | null>(`const e = find(document, ${args}); return e ? center(e) : null;`)) ??
      (await this.inWebviews<Point>(
        `const e = find(doc, ${args}); if (!e) return null;
         const p = center(e); return { x: p.x + offset.x, y: p.y + offset.y };`,
      ))[0]
    );
  }

  /** Waits until the element is visible, in the workbench or in a webview. */
  async see(query: Query, timeout?: number): Promise<Point> {
    return waitFor(describe(query), () => this.locate(query), timeout);
  }

  /** The visible text of the workbench and of every shown webview. */
  async text(): Promise<{ workbench: string; webviews: string[] }> {
    return {
      workbench: await this.page.evaluate<string>("return visibleText(document);"),
      webviews: await this.inWebviews<string>("return visibleText(doc);"),
    };
  }

  /**
   * Like see(), but the element has stayed in place for a moment: things still move while they appear,
   * and VS Code's context menus ignore a click in their first 100 ms.
   */
  private async settled(query: Query): Promise<Point> {
    return waitFor(`${describe(query)} to stay in place`, async () => {
      const before = await this.see(query);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const after = await this.locate(query);
      return after && after.x === before.x && after.y === before.y ? after : undefined;
    });
  }

  private mouse(type: string, point: Point, button = "none"): Promise<unknown> {
    return this.page.send("Input.dispatchMouseEvent", { type, ...point, button, clickCount: type === "mouseMoved" ? 0 : 1 });
  }

  async hover(query: Query): Promise<void> {
    await this.mouse("mouseMoved", await this.see(query));
  }

  async click(query: Query, button: "left" | "right" = "left"): Promise<void> {
    await this.clickAt(await this.settled(query), button);
  }

  /** For a position the caller has found itself, e.g. in a panel that is being rebuilt. */
  async clickAt(point: Point, button: "left" | "right" = "left"): Promise<void> {
    await this.mouse("mouseMoved", point);
    await this.mouse("mousePressed", point, button);
    await this.mouse("mouseReleased", point, button);
  }

  /**
   * Drags one element onto another. Chromium would hand a drag to the system, which a window in the
   * background cannot do, so it is intercepted and replayed as drag events.
   */
  async drag(from: Query, to: Query): Promise<void> {
    const start = await this.settled(from);
    await this.page.send("Input.setInterceptDrags", { enabled: true });
    let data: unknown;
    this.page.listeners.set("Input.dragIntercepted", (params) => (data = (params as { data: unknown }).data));
    try {
      await this.mouse("mouseMoved", start);
      await this.mouse("mousePressed", start, "left");
      const end = await this.see(to);
      // Far enough that it counts as a drag and not as a click.
      for (const point of [{ x: start.x + 10, y: start.y + 10 }, end]) {
        await this.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point, button: "left", buttons: 1 });
      }
      await waitFor("the drag to start", async () => data);
      for (const type of ["dragEnter", "dragOver", "drop"]) {
        await this.page.send("Input.dispatchDragEvent", { type, ...end, data });
      }
      await this.mouse("mouseReleased", end, "left");
    } finally {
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
    // A window in the background can end up with no focused element at all; keys would get lost.
    await this.page.evaluate("if (!document.hasFocus() && document.activeElement === document.body) window.focus(); return 1;");
    const event = { key: name === "Space" ? " " : name, code, modifiers, windowsVirtualKeyCode };
    await this.page.send("Input.dispatchKeyEvent", { type: name === "Enter" && !text ? "rawKeyDown" : "keyDown", ...event, ...(name === "Enter" && text ? { text: "\r" } : {}) });
    await this.page.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }

  /** Runs a command through the command palette, by (part of) its title. */
  async command(title: string): Promise<void> {
    await this.key("F1");
    await this.see({ selector: ".quick-input-widget input" });
    await this.type(title);
    await this.see({ text: title, selector: ".quick-input-list .monaco-list-row.focused" });
    await this.key("Enter");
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
