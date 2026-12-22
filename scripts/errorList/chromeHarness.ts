// Runs harness.html (the Error List's webview with made-up entries) in a headless Chrome and returns
// what harness.js measured. Used by the benchmark (benchmark.ts) and by the performance test
// (test/errorList/errorListPerformance.test.ts). VS Code's webviews are Chromium too.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

export interface StepResult {
  step: string;
  /** From the action until the browser laid the table out and drew a frame. */
  ms: number;
  /** The table rows the page holds after the step. */
  rowsInDom: number;
}

export interface HarnessRun {
  n: number;
  domNodes: number;
  results: StepResult[];
}

/** Chrome or Chromium of this machine; CHROME_PATH names another. Undefined when there is none. */
export function findChrome(): string | undefined {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate));
}

interface Cdp {
  send: (method: string, params?: object) => Promise<any>;
  /** Calls `listener` with the params of each event named `method`. */
  on: (method: string, listener: (params: any) => void) => void;
  close: () => void;
}

/** A minimal DevTools protocol client over the WebSocket Node has built in. */
async function connect(url: string): Promise<Cdp> {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  const listeners = new Map<string, ((params: any) => void)[]>();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method) {
      for (const listener of listeners.get(message.method) ?? []) {
        listener(message.params);
      }
    }
    const waiter = message.id === undefined ? undefined : pending.get(message.id);
    if (waiter) {
      pending.delete(message.id);
      if (message.error) {
        waiter.reject(new Error(message.error.message));
      } else {
        waiter.resolve(message.result);
      }
    }
  });
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      }),
    on: (method, listener) => listeners.set(method, [...(listeners.get(method) ?? []), listener]),
    close: () => socket.close(),
  };
}

/** A headless Chrome with one page, ready to run the harness. */
export interface HarnessBrowser {
  run(n: number): Promise<HarnessRun>;
  close(): Promise<void>;
}

export async function openHarness(chrome = findChrome()): Promise<HarnessBrowser> {
  if (!chrome) {
    throw new Error("No Chrome or Chromium found; set CHROME_PATH.");
  }
  const profile = mkdtempSync(path.join(tmpdir(), "cse-error-list-bench-"));
  const child = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--window-size=1600,900",
      "--no-first-run",
      "--no-default-browser-check",
      // CI runners (Ubuntu 24.04 restricts the user namespaces Chrome's sandbox needs) and containers
      // running as root: the page is our own file, so the sandbox can go there.
      ...(process.env.CI || process.getuid?.() === 0 ? ["--no-sandbox"] : []),
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  const close = async (): Promise<void> => {
    child.kill();
    // Chrome still writes to its profile while it shuts down: wait for it before removing the profile.
    await exited;
    try {
      // Its helper processes (crash handler, GPU) can outlive it by a moment, so try a few times.
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // A leftover folder in the temp directory is harmless; it must not fail the run.
    }
  };
  try {
    const browserUrl = await new Promise<string>((resolve, reject) => {
      let output = "";
      child.stderr.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(output);
        if (match) {
          resolve(match[1]);
        }
      });
      child.once("exit", (code) => reject(new Error(`Chrome exited (${code}): ${output}`)));
    });
    const port = new URL(browserUrl).port;
    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
    const page = targets.find((target) => target.type === "page");
    if (!page) {
      throw new Error("Chrome opened no page.");
    }
    const harness = pathToFileURL(path.join(__dirname, "harness.html")).toString();
    return { run: (n) => runOnce(page.webSocketDebuggerUrl, harness, n), close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Loads the harness afresh (no state from an earlier run) and runs its steps with `n` entries. */
async function runOnce(pageUrl: string, harness: string, n: number): Promise<HarnessRun> {
  const page = await connect(pageUrl);
  // An error in the list's script (in a message or click handler) would only make the steps look
  // fast: any error fails the run.
  const errors: string[] = [];
  page.on("Runtime.exceptionThrown", (params) => errors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text));
  page.on("Runtime.consoleAPICalled", (params) => {
    if (params.type === "error") {
      errors.push(params.args.map((arg: { value?: unknown; description?: string }) => arg.value ?? arg.description).join(" "));
    }
  });
  try {
    await page.send("Runtime.enable");
    await page.send("Page.enable");
    await page.send("Page.navigate", { url: harness });
    let loaded = false;
    for (let i = 0; i < 100 && !loaded; i++) {
      const { result } = await page.send("Runtime.evaluate", { expression: "typeof window.runBenchmark" });
      loaded = result.value === "function";
      if (!loaded) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    if (!loaded) {
      throw new Error("The harness did not load.");
    }
    const { result, exceptionDetails } = await page.send("Runtime.evaluate", {
      expression: `window.runBenchmark(${n})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    if (errors.length > 0) {
      throw new Error(`The Error List's script failed:\n${errors.join("\n")}`);
    }
    return result.value as HarnessRun;
  } finally {
    page.close();
  }
}

/** The median of each step over several runs of the same count: one slow run does not count. */
export function medianRun(runs: HarnessRun[]): HarnessRun {
  const median = (values: number[]): number => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  return {
    n: runs[0].n,
    domNodes: Math.max(...runs.map((run) => run.domNodes)),
    results: runs[0].results.map((first, i) => ({
      step: first.step,
      ms: Math.round(median(runs.map((run) => run.results[i].ms)) * 10) / 10,
      rowsInDom: Math.max(...runs.map((run) => run.results[i].rowsInDom)),
    })),
  };
}
