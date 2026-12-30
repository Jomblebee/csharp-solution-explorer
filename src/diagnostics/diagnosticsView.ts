// The Diagnostics window: memory and CPU of the program being debugged, as in Visual Studio's Diagnostic
// Tools. It opens on the right when debugging starts, unless the user switched that off.

import * as path from "node:path";
import * as vscode from "vscode";
import { DEBUG_TYPE } from "../debug/debugConfig.js";
import { errorText } from "../shared/errorText.js";
import { buildPanelHtml } from "../shared/webviewHtml.js";
import { findDiagnosticPort, type EventSubscription } from "./diagnosticPort.js";
import { subscribeToCounters } from "./counters.js";
import { DiagnosticsRun } from "./diagnosticsRun.js";
import { takeHeapSnapshot } from "./heapSnapshot.js";

const VIEW_ID = "csharpSolutionExplorer.diagnostics";
const SECTION = "csharpSolutionExplorer.debug";
const OPEN_SETTING = "openDiagnostics";

/** The program is started before its runtime opens the port. */
const PORT_TIMEOUT_MS = 30_000;
const PORT_POLL_MS = 100;
/** The counters of one second arrive together. */
const INTERVAL_END_MS = 100;

interface AdapterMessage {
  type?: string;
  event?: string;
  command?: string;
  success?: boolean;
  body?: { systemProcessId?: number };
}

type Incoming = { type: "ready" } | { type: "snapshot" } | { type: "openOnStart"; value: boolean };

const opensOnStart = (): boolean => vscode.workspace.getConfiguration(SECTION).get<boolean>(OPEN_SETTING, true);

export class DiagnosticsView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private run: DiagnosticsRun | undefined;
  /** The program of `run`, while it runs. */
  private program: { sessionId: string; pid: number; typeNames: Map<number, string> } | undefined;
  private subscription: EventSubscription | undefined;
  /** Ends the snapshot that is being taken. */
  private snapshot: AbortController | undefined;
  private snapshotError: string | undefined;
  private intervalEnd: NodeJS.Timeout | undefined;
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly output: vscode.OutputChannel,
  ) {
    this.disposables = [
      vscode.window.registerWebviewViewProvider(VIEW_ID, this),
      vscode.debug.registerDebugAdapterTrackerFactory(DEBUG_TYPE, {
        createDebugAdapterTracker: (session) => this.track(session),
      }),
      vscode.debug.onDidTerminateDebugSession((session) => this.ended(session.id)),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(`${SECTION}.${OPEN_SETTING}`)) {
          this.postState();
        }
      }),
    ];
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
    };
    view.webview.html = buildPanelHtml({
      webview: view.webview,
      extensionUri: this.extensionUri,
      title: "Diagnostics",
      styles: ["diagnostics/main.css"],
      scripts: ["shared/dom.js", "diagnostics/charts.js", "diagnostics/snapshots.js", "diagnostics/main.js"],
    });
    view.webview.onDidReceiveMessage((message: Incoming) => {
      if (message.type === "ready") {
        this.measure();
        this.postState();
        this.postSnapshots();
      } else if (message.type === "snapshot") {
        void this.takeSnapshot();
      } else {
        void vscode.workspace.getConfiguration(SECTION).update(OPEN_SETTING, message.value, vscode.ConfigurationTarget.Global);
      }
    });
    view.onDidDispose(() => (this.view = undefined));
  }

  /** Lists the objects of the program. It has to run: at a breakpoint nothing in it does. */
  async takeSnapshot(): Promise<void> {
    const { run, program } = this;
    if (!run || !program || run.status !== "running" || this.snapshot) {
      return;
    }
    const snapshot = new AbortController();
    this.snapshot = snapshot;
    this.snapshotError = undefined;
    this.postSnapshots();
    try {
      const port = await findDiagnosticPort(program.pid);
      if (!port) {
        throw new Error("the program has no diagnostic port");
      }
      run.addSnapshot(await takeHeapSnapshot(port, program.typeNames, snapshot.signal));
    } catch (error) {
      if (!snapshot.signal.aborted) {
        this.output.appendLine(`Diagnostics: no snapshot: ${errorText(error)}`);
        this.snapshotError = `No snapshot: ${errorText(error)}.`;
      }
    }
    if (this.snapshot === snapshot) {
      this.snapshot = undefined;
      this.postSnapshots();
    }
  }

  /** The current run, for the integration tests. */
  current(): { status?: string; samples: number; breaks: number; visible: boolean; memory?: number; snapshots: DiagnosticsRun["snapshots"] } {
    const { run } = this;
    return {
      status: run?.status,
      samples: run?.samples.length ?? 0,
      breaks: run?.breaks.length ?? 0,
      visible: this.view?.visible ?? false,
      memory: run?.samples.at(-1)?.memory,
      snapshots: run?.snapshots ?? [],
    };
  }

  dispose(): void {
    this.program = undefined;
    this.stopMeasuring();
    vscode.Disposable.from(...this.disposables).dispose();
  }

  private track(session: vscode.DebugSession): vscode.DebugAdapterTracker | undefined {
    const { noDebug, withoutDebugging, processId, project } = session.configuration;
    // Not for Ctrl+F5, and not for a test being debugged, which has no project.
    if (noDebug === true || withoutDebugging === true || typeof project !== "string") {
      return undefined;
    }
    return {
      onDidSendMessage: (message: AdapterMessage) => {
        // A program in a terminal is attached to; then no event names it, but the configuration does.
        const attached = message.command === "launch" && message.success === true ? Number(processId) : NaN;
        const pid = message.event === "process" ? (message.body?.systemProcessId ?? NaN) : attached;
        if (pid > 0) {
          this.started(session, pid, path.basename(project, path.extname(project)));
        } else if (this.run && this.program?.sessionId === session.id) {
          if (message.event === "stopped") {
            this.run.pause();
            this.postState();
          } else if (this.run.status === "paused" && (message.event === "continued" || isResumed(message))) {
            this.run.status = "running";
            this.postState();
          }
        }
      },
    };
  }

  private started(session: vscode.DebugSession, pid: number, name: string): void {
    if (this.program?.pid === pid) {
      return;
    }
    this.stopMeasuring();
    this.run = new DiagnosticsRun(name);
    this.program = { sessionId: session.id, pid, typeNames: new Map() };
    this.snapshotError = undefined;
    this.postState();
    this.postSnapshots();
    if (opensOnStart()) {
      this.measure();
      void vscode.commands.executeCommand(`${VIEW_ID}.focus`, { preserveFocus: true });
    } else if (this.view?.visible) {
      this.measure();
    }
  }

  private ended(sessionId: string): void {
    if (this.program?.sessionId !== sessionId || !this.run) {
      return;
    }
    this.program = undefined;
    this.stopMeasuring();
    this.run.status = "ended";
    this.postState();
    this.postSnapshots();
  }

  /** Starts reading the counters, unless that is already under way or there is no program. */
  private measure(): void {
    const { run, program } = this;
    if (!run || !program || this.subscription) {
      return;
    }
    // Takes the place until the port is there, so that nobody starts a second time.
    const pending: EventSubscription = { done: Promise.resolve(), stop: () => undefined };
    this.subscription = pending;
    void (async () => {
      const deadline = Date.now() + PORT_TIMEOUT_MS;
      for (;;) {
        const port = await findDiagnosticPort(program.pid);
        if (this.program !== program) {
          return;
        }
        try {
          if (port) {
            const subscription = subscribeToCounters(port, (counter) => {
              clearTimeout(this.intervalEnd);
              this.report(run, run.add(counter));
              this.intervalEnd = setTimeout(() => this.report(run, run.complete()), INTERVAL_END_MS);
            });
            this.subscription = subscription;
            await subscription.done;
            return;
          }
        } catch (error) {
          if (this.program !== program) {
            return;
          }
          if (run.samples.length > 0 || Date.now() > deadline) {
            throw error;
          }
          this.subscription = pending;
        }
        if (Date.now() > deadline) {
          throw new Error("the program has no diagnostic port");
        }
        await new Promise((resolve) => setTimeout(resolve, PORT_POLL_MS));
      }
    })().catch((error: unknown) => {
      this.output.appendLine(`Diagnostics: ${errorText(error)}`);
      if (run === this.run && this.program) {
        run.status = "unavailable";
        this.postState();
      }
    });
  }

  private report(run: DiagnosticsRun, sample: ReturnType<DiagnosticsRun["complete"]>): void {
    if (!sample || run !== this.run) {
      return;
    }
    if (run.status === "waiting") {
      run.status = "running";
      this.postState();
    } else {
      void this.view?.webview.postMessage({ type: "sample", sample });
    }
  }

  private stopMeasuring(): void {
    clearTimeout(this.intervalEnd);
    this.subscription?.stop();
    this.subscription = undefined;
    this.snapshot?.abort();
    this.snapshot = undefined;
  }

  /** Apart from the state, which goes out far more often: the lists are long. */
  private postSnapshots(): void {
    void this.view?.webview.postMessage({
      type: "snapshots",
      snapshots: this.run?.snapshots ?? [],
      taking: this.snapshot !== undefined,
      error: this.snapshotError,
    });
  }

  private postState(): void {
    const { run } = this;
    void this.view?.webview.postMessage({
      type: "state",
      openOnStart: opensOnStart(),
      run: run && { name: run.name, status: run.status, samples: run.samples, breaks: run.breaks },
    });
  }
}

/** netcoredbg does not always report that the program goes on; the answer to such a request tells it too. */
function isResumed(message: AdapterMessage): boolean {
  return message.type === "response" && ["continue", "next", "stepIn", "stepOut"].includes(message.command ?? "");
}
