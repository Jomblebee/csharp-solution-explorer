// Ties a browser window to the program F5 started: opens it once the program answers, ends the
// program when the user closes it, closes it when the program ends, and keeps it over a restart.

import * as vscode from "vscode";
import * as path from "node:path";
import { ownsRestart } from "../debug/debugConfig.js";
import { errorText } from "../shared/errorText.js";
import { closeEndsDebugging, SELECT_BROWSER_COMMAND_ID } from "./browserSettings.js";
import { isRemoteWindow } from "../shared/remoteWindow.js";
import {
  attachFirefoxDebugger,
  FIREFOX_DEBUG_TYPE,
  projectDebugProxy,
  registerFirefoxDebugType,
  type FirefoxSession,
} from "./firefoxDebugging/firefoxSession.js";
import { attachBrowserDebugger, BROWSER_DEBUG_TYPES, hasDebugProxy } from "./webAssemblyDebugging.js";
import { announcedAddress, browserUrl, type AppAddress } from "./window/addresses.js";
import type { BrowserPlan } from "./window/browserPlan.js";
import type { BrowserWindow } from "./window/browserWindow.js";
import { ChromiumWindow } from "./window/chromiumWindow.js";
import { openBrowser } from "./window/openWindow.js";
import { ProcessWindow } from "./window/processWindow.js";
import { waitForAddress } from "./window/readiness.js";

/** A restart that never comes back (its build failed and nobody told us) must not leave a window behind for good. */
const RESTART_TIMEOUT_MS = 10 * 60_000;
/** After this long without an answer the address is probably wrong. */
const SLOW_START_MS = 30_000;
const SHOWN_HINTS_KEY = "csharpSolutionExplorer.browser.shownHints";

interface Run {
  /** Absent for a program without one, which runs with Hot Reload. */
  session?: vscode.DebugSession;
  /** Ends the program. */
  stop: () => void;
  plan: BrowserPlan;
  ended: AbortController;
  announced?: AppAddress;
  /** At a breakpoint; then nothing answers for as long as the user looks at it. */
  paused: boolean;
  /** VS Code has asked this session to end in order to start it again. */
  restarting: boolean;
  window?: BrowserWindow;
  browserSession?: vscode.DebugSession;
  firefox?: FirefoxSession;
}

interface AdapterMessage {
  type?: string;
  event?: string;
  command?: string;
  arguments?: { restart?: boolean };
  body?: { output?: string };
}

export class BrowserCoordinator implements vscode.Disposable {
  private readonly runs = new Map<string, Run>();
  /** Windows of programs being restarted, by project. */
  private readonly kept = new Map<string, { window: BrowserWindow; timer: NodeJS.Timeout }>();
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
    debugType: string,
  ) {
    this.disposables = [
      vscode.debug.registerDebugAdapterTrackerFactory(debugType, {
        createDebugAdapterTracker: (session) => this.track(session),
      }),
      registerFirefoxDebugType(),
      ...[...BROWSER_DEBUG_TYPES, FIREFOX_DEBUG_TYPE].map((type) =>
        vscode.debug.registerDebugAdapterTrackerFactory(type, {
          createDebugAdapterTracker: (session) => this.trackBrowser(session),
        }),
      ),
      vscode.debug.onDidTerminateDebugSession((session) => this.end(session.id)),
    ];
  }

  /** Whether a debug session runs the project, which a restart may be about to end. */
  isRunning(project: string): boolean {
    return [...this.runs.values()].some((run) => run.session && run.plan.project === project);
  }

  /** The browser for a program without a debug session. Call what it returns once the program has ended. */
  accompany(plan: BrowserPlan, stop: () => void): () => void {
    const id = `hot-reload:${plan.project}`;
    this.begin(id, { stop, plan, ended: new AbortController(), paused: false, restarting: false });
    return () => this.end(id);
  }

  /** Closes the window kept for a restart that failed, e.g. because the build did. */
  restartFailed(project: string): void {
    const kept = this.kept.get(project);
    if (kept) {
      clearTimeout(kept.timer);
      this.kept.delete(project);
      void kept.window.close();
    }
  }

  /** What the integration tests see and do. */
  async testAccess(action?: "closePages"): Promise<{ windows: number; urls: string[] }> {
    const windows = [...this.runs.values()].flatMap((run) => (run.window instanceof ChromiumWindow ? [run.window] : []));
    if (action === "closePages") {
      await Promise.all(windows.map((window) => window.closePages()));
    }
    return { windows: windows.length, urls: windows.flatMap((window) => window.urls) };
  }

  dispose(): void {
    vscode.Disposable.from(...this.disposables).dispose();
    for (const run of this.runs.values()) {
      run.ended.abort();
      void run.window?.close();
    }
    for (const project of [...this.kept.keys()]) {
      this.restartFailed(project);
    }
  }

  private track(session: vscode.DebugSession): vscode.DebugAdapterTracker | undefined {
    const plan = session.configuration.browserLaunch as BrowserPlan | undefined;
    if (!plan) {
      return undefined;
    }
    // A restart may use the same session again, so this and not the session's id is one run.
    const run: Run = {
      session,
      stop: () => void vscode.debug.stopDebugging(session),
      plan,
      ended: new AbortController(),
      paused: false,
      restarting: false,
    };
    this.begin(session.id, run);
    return {
      onWillReceiveMessage: (message: AdapterMessage) => {
        if (message.type === "request") {
          run.restarting ||= message.command === "restart" || message.arguments?.restart === true;
        }
      },
      onDidSendMessage: (message: AdapterMessage) => {
        if (message.event === "stopped" || message.event === "continued") {
          run.paused = message.event === "stopped";
        }
        if (message.event === "output" && !run.announced) {
          run.announced = announcedAddress(message.body?.output ?? "");
        }
      },
    };
  }

  private begin(id: string, run: Run): void {
    this.runs.set(id, run);
    void this.start(run).catch((err: unknown) => {
      if (!run.ended.signal.aborted) {
        this.output.appendLine(`Browser: ${errorText(err)}`);
        void vscode.window.showErrorMessage(`The browser could not be opened: ${errorText(err)}`);
      }
    });
  }

  /** VS Code restarts the session in focus; the browser's would only reload the page, with the old program. */
  private trackBrowser(session: vscode.DebugSession): vscode.DebugAdapterTracker | undefined {
    let program = session.parentSession;
    while (program && !this.runs.has(program.id)) {
      program = program.parentSession;
    }
    const target = program;
    if (!target || !ownsRestart(target.configuration)) {
      return undefined;
    }
    return {
      onWillReceiveMessage: (message: AdapterMessage) => {
        if (message.type === "request" && message.command === "restart") {
          void target.customRequest("restart");
        }
      },
    };
  }

  private async start(run: Run): Promise<void> {
    const { plan, ended, session } = run;
    const { signal } = ended;
    const kept = this.kept.get(plan.project);
    if (kept) {
      clearTimeout(kept.timer);
      this.kept.delete(plan.project);
      run.window = kept.window;
    }

    const opensForeignPage = plan.addresses.length === 0 && plan.launchUrl !== undefined && /^https?:/i.test(plan.launchUrl);
    const slow = setInterval(() => {
      // `dotnet watch` builds first, and its terminal says how far it is.
      if (!run.paused && session) {
        clearInterval(slow);
        this.explainNoAnswer(plan);
      }
    }, SLOW_START_MS);
    const address = opensForeignPage
      ? undefined
      : await waitForAddress({
          expected: plan.addresses,
          announced: () => run.announced,
          occupied: plan.occupied,
          unreadable: !session || session.configuration.terminalHost !== undefined,
          paused: () => run.paused,
          signal,
        });
    clearInterval(slow);
    if (signal.aborted) {
      return;
    }
    const url = browserUrl(address?.url ?? "", plan.launchUrl);
    this.output.appendLine(`Browser: ${kept ? "reloading" : "opening"} ${url}`);

    const debugs =
      plan.webAssembly !== undefined && session !== undefined && session.configuration.noDebug !== true && !session.configuration.withoutDebugging;
    const prepare = async (window: ChromiumWindow): Promise<void> => {
      if (debugs && address) {
        await this.debugInBrowser(run, window, address);
      }
    };
    if (run.window) {
      if (run.window instanceof ChromiumWindow) {
        const { window } = run;
        try {
          if (debugs) {
            await window.leavePage();
            await prepare(window);
          }
        } finally {
          // A program that ended meanwhile leaves the empty page to the next restart.
          if (!signal.aborted) {
            await window.returnToPage(url);
          }
        }
        return;
      }
      // Debugging loads the page itself; what cannot be reloaded otherwise the user reloads.
      if (!(run.window instanceof ProcessWindow && debugs && (await this.debugInFirefox(run, run.window, url)))) {
        await run.window.reload();
      }
      return;
    }

    const { browser, window, replacedByDefault, notScriptable } = await openBrowser(url, this.context.globalStorageUri, {
      needsOwnWindow: debugs,
      prepare,
      log: (line) => this.output.appendLine(`Browser: ${line}`),
      prepareFirefox: debugs && projectDebugProxy(plan.project) ? (opened) => this.debugInFirefox(run, opened, url) : undefined,
    });
    if (replacedByDefault) {
      void this.hintOnce(
        `remote:${browser.id}`,
        `${browser.name} cannot be started from a remote window, so the page was opened in your default browser. ` +
          "Closing it does not end the program. With Chrome or Edge this works, and so do C# breakpoints in WebAssembly.",
        "Select Browser",
        SELECT_BROWSER_COMMAND_ID,
      );
    } else if (notScriptable !== undefined) {
      this.output.appendLine(`Browser: controlling Safari failed: ${notScriptable}`);
      void this.hintOnce(
        "safari-not-allowed",
        "Safari opened the page, but closing it does not end the program and stopping does not close it. For that, " +
          "allow VS Code to control Safari in System Settings > Privacy & Security > Automation.",
      );
    } else if (debugs && (browser.family === "firefox" || browser.family === "ladybird") && window && !run.firefox) {
      if (projectDebugProxy(plan.project)) {
        this.output.appendLine(`Browser: ${browser.name} was opened without C# breakpoints.`);
      } else {
        this.explainMissingProxy(plan);
      }
    } else if (debugs && (browser.family === "other" || browser.family === "external")) {
      void this.hintOnce(
        "chromium",
        `C# breakpoints in the browser need Chrome, Edge, Firefox or Ladybird; ${browser.name} was opened without them.`,
        "Select Browser",
        SELECT_BROWSER_COMMAND_ID,
      );
    } else if (debugs && !window && !isRemoteWindow()) {
      void this.hintOnce(
        `profile:${browser.id}`,
        `C# breakpoints in the browser need a window of our own; ${browser.name} was opened with the profile its arguments name.`,
      );
    }
    if (!window) {
      return;
    }
    if (signal.aborted) {
      await window.close();
      return;
    }
    run.window = window;
    void window.closedByUser.then(() => this.closedByUser(window));
  }

  private closedByUser(window: BrowserWindow): void {
    for (const [project, kept] of this.kept) {
      if (kept.window === window) {
        clearTimeout(kept.timer);
        this.kept.delete(project);
      }
    }
    // A restarted program has the window from the run before, so the current run is looked up.
    for (const run of this.runs.values()) {
      if (run.window === window) {
        run.window = undefined;
        if (closeEndsDebugging()) {
          this.output.appendLine("Browser: the window was closed, ending the program.");
          run.stop();
        }
      }
    }
  }

  private end(id: string): void {
    const run = this.runs.get(id);
    if (!run) {
      return;
    }
    this.runs.delete(id);
    run.ended.abort();
    if (run.browserSession) {
      void vscode.debug.stopDebugging(run.browserSession);
    }
    if (run.firefox) {
      const { session: browserSession, dispose } = run.firefox;
      void Promise.resolve(browserSession && vscode.debug.stopDebugging(browserSession)).then(dispose, dispose);
    }
    const { window, plan } = run;
    if (!window) {
      return;
    }
    if (!run.restarting) {
      void window.close();
      return;
    }
    this.restartFailed(plan.project);
    this.kept.set(plan.project, {
      window,
      timer: setTimeout(() => this.restartFailed(plan.project), RESTART_TIMEOUT_MS),
    });
  }

  private async debugInBrowser(run: Run, window: ChromiumWindow, address: AppAddress): Promise<void> {
    const { signal } = run.ended;
    const { session } = run;
    if (!session) {
      return;
    }
    const endpoint = await window.debugEndpoint();
    const proxy = await hasDebugProxy(address, endpoint, signal).catch((err: unknown) => {
      this.output.appendLine(`Browser: asking for the .NET debug proxy failed: ${errorText(err)}`);
      return false;
    });
    if (signal.aborted) {
      return;
    }
    if (!proxy) {
      this.explainMissingProxy(run.plan);
      return;
    }
    run.browserSession = await attachBrowserDebugger({ program: session, project: run.plan.project, address, endpoint });
    if (signal.aborted && run.browserSession) {
      await vscode.debug.stopDebugging(run.browserSession);
    }
  }

  /** Whether the page is being loaded with the debugger attached. */
  private async debugInFirefox(run: Run, window: ProcessWindow, url: string): Promise<boolean> {
    const proxyHost = projectDebugProxy(run.plan.project);
    if (!window.debugging || !proxyHost || !run.session) {
      return false;
    }
    try {
      const firefox = await attachFirefoxDebugger({
        program: run.session,
        proxyHost,
        endpoint: window.debugging,
        log: (text) => this.output.appendLine(`Browser: ${text}`),
      });
      if (run.ended.signal.aborted) {
        firefox.dispose();
        return true;
      }
      run.firefox = firefox;
      await firefox.navigate(url);
      return true;
    } catch (err) {
      this.output.appendLine(`Browser: C# breakpoints are not possible: ${errorText(err)}`);
      return false;
    }
  }

  private explainNoAnswer({ project, addresses }: BrowserPlan): void {
    const [address] = addresses;
    if (address) {
      void this.hintOnce(
        `no-answer:${project}`,
        `${path.basename(project, path.extname(project))} is running, but nothing answers at ${address.url} yet, so no browser was opened. ` +
          "If the program uses another address, set applicationUrl in Properties/launchSettings.json.",
      );
    }
  }

  private explainMissingProxy(plan: BrowserPlan): void {
    if (plan.webAssembly === "hosted") {
      void this.hintOnce(
        `proxy:${plan.project}`,
        "C# breakpoints in the browser do not work for this project: its server does not call " +
          "app.UseWebAssemblyDebugging(), or its .NET version no longer supports it (.NET 11 and later). " +
          "Breakpoints in the server's code work as usual.",
      );
    } else {
      void this.hintOnce(
        `proxy:${plan.project}`,
        "C# breakpoints do not work for this project: its .NET version no longer has the debug proxy for " +
          "Blazor WebAssembly (.NET 11 and later). The app runs normally.",
      );
    }
  }

  private async hintOnce(id: string, message: string, action?: string, command?: string): Promise<void> {
    const shown = this.context.globalState.get<string[]>(SHOWN_HINTS_KEY, []);
    if (shown.includes(id)) {
      this.output.appendLine(message);
      return;
    }
    await this.context.globalState.update(SHOWN_HINTS_KEY, [...shown, id]);
    const choice = await vscode.window.showInformationMessage(message, ...(action ? [action] : []));
    if (choice !== undefined && choice === action && command) {
      await vscode.commands.executeCommand(command);
    }
  }
}
