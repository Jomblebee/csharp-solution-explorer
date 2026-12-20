// Runs inside the VS Code that run.ts starts (as its --extensionTestsPath): arranges one scene after
// the other through commands and captures the window through the Chrome DevTools Protocol on the
// port run.ts opened. Each scene waits for what it shows (diagnostics, a stopped debugger, a finished
// test run), then gives the UI a moment to paint.

import { copyFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

const workspace = process.env.CSE_SHOT_WORKSPACE ?? "";
const outDir = process.env.CSE_SHOT_OUT ?? "";
const port = Number(process.env.CSE_SHOT_PORT ?? "9339");
const sample = process.env.CSE_SHOT_SAMPLE ?? "";
const walkthroughDir = process.env.CSE_SHOT_WALKTHROUGH ?? "";

/**
 * Logical size of the window; captured at twice the pixels so the pictures stay sharp. Smaller than
 * a typical screen on purpose: the README shows them about 900 pixels wide, and text must stay
 * readable there.
 */
const WIDTH = 1440;
const HEIGHT = 900;
/** VS Code's custom title bar, cut off: in this window it reads "[Extension Development Host]". */
const TITLE_BAR = 35;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(what: string, timeoutMs: number, probe: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

/**
 * A DevTools session on one target. It stays open: settings such as the emulated window size last
 * only as long as the session that made them.
 */
class Session {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private constructor(private readonly socket: WebSocket) {
    socket.onmessage = (message) => {
      const reply = JSON.parse(String(message.data)) as { id?: number; result?: unknown; error?: { message: string } };
      const waiting = reply.id === undefined ? undefined : this.pending.get(reply.id);
      if (!waiting || reply.id === undefined) {
        return;
      }
      this.pending.delete(reply.id);
      if (reply.error) {
        waiting.reject(new Error(reply.error.message));
      } else {
        waiting.resolve(reply.result);
      }
    };
  }

  static async open(target: Target): Promise<Session> {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    return new Session(socket);
  }

  send<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.socket.close();
  }
}

async function targets(): Promise<Target[]> {
  return (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Target[];
}

let page: Session;

async function capture(name: string): Promise<void> {
  await exec("notifications.clearAll");
  // The pointer rests on an empty spot of the editor, so no tooltip shows.
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: WIDTH - 40, y: HEIGHT - 120 });
  await sleep(2_500);
  const { data } = await page.send<{ data: string }>("Page.captureScreenshot", {
    format: "png",
    clip: { x: 0, y: TITLE_BAR, width: WIDTH, height: HEIGHT - TITLE_BAR, scale: 1 },
  });
  writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, "base64"));
  console.log(`  captured ${name}.png`);
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the workbench parts matching `selectors` sit together, in logical pixels. */
async function boxOf(selectors: string[]): Promise<Box> {
  const result = await page.send<{ result: { value?: Box } }>("Runtime.evaluate", {
    expression: `(() => {
      const rects = ${JSON.stringify(selectors)}.map((s) => document.querySelector(s)).filter(Boolean)
        .map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
      if (rects.length === 0) return undefined;
      const x = Math.min(...rects.map((r) => r.left)), y = Math.min(...rects.map((r) => r.top));
      return { x, y, width: Math.max(...rects.map((r) => r.right)) - x, height: Math.max(...rects.map((r) => r.bottom)) - y };
    })()`,
    returnByValue: true,
  });
  const box = result.result.value;
  if (!box) {
    throw new Error(`None of ${selectors.join(", ")} is on screen`);
  }
  return box;
}

/**
 * A cut-out for the walkthrough: the parts matching `selectors`, at most `maxWidth` × `maxHeight`
 * logical pixels from their top left, or from `offsetY` below it. Saved at 1.2× so the walkthrough's narrow side shows it sharp
 * without making the package heavy.
 */
async function cut(name: string, selectors: string[], maxWidth: number, maxHeight: number, offsetY = 0): Promise<void> {
  await exec("notifications.clearAll");
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: WIDTH - 40, y: HEIGHT - 120 });
  await sleep(1_500);
  const box = await boxOf(selectors);
  const y = Math.max(box.y, TITLE_BAR) + offsetY;
  const { data } = await page.send<{ data: string }>("Page.captureScreenshot", {
    format: "png",
    clip: { x: box.x, y, width: Math.min(box.width, maxWidth), height: Math.min(box.y + box.height - y, maxHeight), scale: 0.6 },
  });
  writeFileSync(path.join(walkthroughDir, `${name}.png`), Buffer.from(data, "base64"));
  console.log(`  cut ${name}.png`);
}

async function key(name: string, code: number): Promise<void> {
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code });
  }
}

/**
 * Runs `expression` in the webview whose document has `marker` (a CSS selector), with `d` its
 * document. Webviews are iframes of their own, out of reach of the workbench page.
 */
async function inWebview(marker: string, expression: string): Promise<unknown> {
  for (const target of (await targets()).filter((t) => t.type === "iframe")) {
    const session = await Session.open(target);
    try {
      const result = await session.send<{ result?: { value?: unknown } }>("Runtime.evaluate", {
        expression: `(() => { const f = document.querySelector('iframe#active-frame') || document.querySelector('iframe');
          const d = f && f.contentWindow && f.contentWindow.document;
          if (!d || !d.querySelector(${JSON.stringify(marker)})) return '__skip';
          return (${expression}); })()`,
        returnByValue: true,
      });
      if (result.result?.value !== "__skip") {
        return result.result?.value;
      }
    } finally {
      session.close();
    }
  }
  return "__skip";
}

async function open(relative: string, line?: number): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(path.join(workspace, relative));
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  if (line !== undefined) {
    const position = new vscode.Position(line, 0);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }
  return editor;
}

const exec = (command: string, ...args: unknown[]): Thenable<unknown> => vscode.commands.executeCommand(command, ...args);

/** Picks an entry of the quick pick that `command` opens by typing, as a user would. */
async function pick(command: string, text: string): Promise<void> {
  void exec(command);
  await sleep(1_500);
  await page.send("Input.insertText", { text });
  await sleep(500);
  await key("Enter", 13);
  await sleep(500);
}

async function setUp(): Promise<void> {
  const workbench = (await targets()).find((t) => t.type === "page" && t.url.includes("workbench"));
  if (!workbench) {
    throw new Error("No workbench page on the DevTools port");
  }
  page = await Session.open(workbench);
  await page.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 2, mobile: false });
  await exec("workbench.action.closeAuxiliaryBar");
  await exec("workbench.view.extension.csharp-solution-explorer-activitybar");
  const editor = await open("src/TaskFlow.Domain/Entities/Tag.cs");
  await waitFor("the language server", 600_000, async () => {
    const symbols = await vscode.commands.executeCommand<unknown[] | undefined>(
      "vscode.executeDocumentSymbolProvider",
      editor.document.uri,
    );
    return symbols && symbols.length > 0 ? true : undefined;
  });
  await pick("csharpSolutionExplorer.selectStartupProject", "TaskFlow.Web");
  await exec("workbench.action.closeAllEditors");
}

/** The tree with its problem markers, a C# file, and the Error List below. */
async function hero(): Promise<void> {
  const editor = await open("src/TaskFlow.Domain/Entities/Project.cs", 14);
  // Only the seeded problems: anything else would mean the workspace is not loaded yet.
  await waitFor("the seeded error, and no other", 180_000, () => {
    const errors = vscode.languages
      .getDiagnostics()
      .flatMap(([, list]) => list)
      .filter((d) => d.severity === vscode.DiagnosticSeverity.Error);
    return errors.length === 1 && vscode.languages.getDiagnostics(editor.document.uri).includes(errors[0]) ? true : undefined;
  });
  await exec("csharpSolutionExplorer.errorList.show");
  await exec("workbench.view.extension.csharp-solution-explorer-activitybar");
  await vscode.window.showTextDocument(editor.document);
  await capture("hero");
  await cut("error-list", [".part.panel"], 1100, 330);
  await exec("workbench.action.closePanel");
  await cut("solution", [".part.sidebar"], 400, 600);
  // Member completion after `Tasks.` in the seeded method.
  const active = vscode.window.activeTextEditor ?? editor;
  const after = new vscode.Position(15, active.document.lineAt(15).text.indexOf("Tasks.") + "Tasks.".length);
  active.selection = new vscode.Selection(after, after);
  await exec("editor.action.triggerSuggest");
  await sleep(3_000);
  // From the method's signature down, so the list below the cursor fits.
  await cut("intellisense", [".part.editor"], 820, 470, 230);
  await exec("hideSuggestWidget");
  await exec("workbench.action.closeAllEditors");
  // The seeded error would stop the builds of the next scenes.
  const project = path.join("src", "TaskFlow.Domain", "Entities", "Project.cs");
  copyFileSync(path.join(sample, project), path.join(workspace, project));
}

/** F5 into the web app, stopped at a breakpoint with its variables. */
async function debugging(): Promise<void> {
  const program = "src/TaskFlow.Web/Program.cs";
  await open(program, 16);
  const location = new vscode.Location(vscode.Uri.file(path.join(workspace, program)), new vscode.Position(16, 0));
  vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(location)]);
  const started = await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
    type: "csharp-netcoredbg",
    request: "launch",
    name: "TaskFlow.Web",
    project: path.join(workspace, "src", "TaskFlow.Web", "TaskFlow.Web.csproj"),
  });
  if (!started) {
    throw new Error("The debug session did not start");
  }
  await waitFor("the breakpoint", 300_000, () => (vscode.debug.activeStackItem ? true : undefined));
  await exec("workbench.view.debug");
  await exec("workbench.action.closePanel");
  // Expands Locals, the first entry of the Variables view.
  await exec("workbench.debug.action.focusVariablesView");
  await sleep(500);
  // The view gets focus without a selected row: the first arrow selects Locals, the next expands it.
  await key("ArrowDown", 40);
  await key("ArrowRight", 39);
  await capture("debugging");
  await cut("debugging", [".part.sidebar", ".part.editor"], 1000, 420);
  await vscode.debug.stopDebugging();
  vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
  await exec("workbench.action.closePanel");
  await exec("workbench.action.closeAllEditors");
}

/** All tests run, with the Testing view and the Test Run Dashboard. */
async function tests(): Promise<void> {
  await exec("workbench.view.testing.focus");
  await Promise.race([exec("testing.runAll"), sleep(300_000)]);
  await exec("csharpSolutionExplorer.showTestRunDashboard");
  await exec("workbench.action.closePanel");
  await capture("tests");
  await cut("tests", [".part.editor"], 1200, 420);
  await exec("workbench.action.closeAllEditors");
}

/** The solution-wide NuGet manager on its Installed tab. */
async function nuget(): Promise<void> {
  await exec("workbench.view.extension.csharp-solution-explorer-activitybar");
  await exec("csharpSolutionExplorer.openPackageManager");
  const clicked = await waitFor("the NuGet manager", 60_000, async () => {
    const result = await inWebview(
      "button.tab",
      `(() => { const tab = [...d.querySelectorAll('button.tab')].find((e) => e.textContent.trim().startsWith('Installed'));
        if (!tab) return undefined; tab.click(); return true; })()`,
    );
    return result === true ? true : undefined;
  });
  if (clicked) {
    await sleep(10_000);
  }
  await capture("nuget");
  await cut("nuget", [".part.editor"], 900, 480);
  await exec("workbench.action.closeAllEditors");
}

export async function run(): Promise<void> {
  await setUp();
  try {
    for (const scene of [hero, debugging, tests, nuget]) {
      console.log(`Scene ${scene.name}`);
      await scene();
    }
  } finally {
    page.close();
  }
}
