// Debugs the C# of a Blazor WebAssembly page in Firefox or Ladybird: translates between VS Code's
// debug adapter protocol and Firefox's, with the .NET debug proxy in between, which turns the page's
// C# into sources, frames and variables. JavaScript is left alone.

import { realpathSync } from "node:fs";
import * as net from "node:net";
import { fileURLToPath } from "node:url";
import { selectedTab } from "./emptyPage.js";
import { RdpConnection, type RdpPacket } from "./rdpConnection.js";
import { displayValue, expandable, type RdpValue } from "./rdpValues.js";

/** The function in which the .NET runtime stops the page for its debugger. */
const RUNTIME_STOP = /mono_wasm_fire_debugger_agent_message_with_data_to_pause$/;
/** Where the runtime waits once at start-up, before any C# of the app, if `dotnetDebugger` is set. */
const RUNTIME_READY = /mono_wasm_runtime_ready$/;
const ATTACH_INTERVAL_MS = 100;
/** A page without .NET never gets ready. */
const ATTACH_ATTEMPTS = 1_200;
const CONNECT_TIMEOUT_MS = 20_000;
const RECONNECT_TIMEOUT_MS = 8_000;
const MAX_RECONNECTS = 10;
const STABLE_MS = 1_000;
const RUNTIME_TIMEOUT_MS = 30_000;
const THREAD_ID = 1;

interface DapRequest {
  seq: number;
  type: string;
  command: string;
  arguments?: Record<string, unknown>;
}

interface Breakpoint {
  id: number;
  line: number;
  condition?: string;
  verified: boolean;
}

interface Target {
  actor: string;
  threadActor: string;
  consoleActor: string;
  url?: string;
}

interface Frame {
  actor: string;
  displayName?: string;
  where?: { actor?: string; line?: number; column?: number };
}

export class FirefoxDebugger {
  /** Resolves once VS Code has handed over its breakpoints and the browser is connected. */
  readonly ready: Promise<void>;
  private setReady!: () => void;
  private seq = 0;
  private nextBreakpoint = 1;
  private readonly breakpoints = new Map<string, Breakpoint[]>();
  /** C# files of the page: real path to the address the proxy knows them by. */
  private readonly sources = new Map<string, string>();
  private readonly sourceActors = new Map<string, string>();
  private connection: RdpConnection | undefined;
  private tab: string | undefined;
  private target: Target | undefined;
  private runtimeReady = false;
  private runtimeAnnounced = false;
  /** Settled once the page's .NET runtime is found and has the breakpoints. */
  private runtime: Promise<void> = Promise.resolve();
  private runtimeFound: () => void = () => {};
  private frames: Frame[] = [];
  private references: { actor: string; frame: boolean }[] = [];
  private connectedAt = 0;
  private pageReplaced = false;
  /** In a row, without a connection that lasted. */
  private reconnects = 0;
  private stepping = false;
  private ended = false;

  constructor(
    private readonly port: number,
    private readonly send: (message: object) => void,
    private readonly log: (text: string) => void = () => {},
  ) {
    this.ready = new Promise((resolve) => (this.setReady = resolve));
  }

  handle(request: DapRequest): void {
    if (request.type !== "request") {
      return;
    }
    this.answer(request.command, request.arguments ?? {}).then(
      (body) => this.respond(request, true, { body }),
      (err: unknown) => this.respond(request, false, { message: err instanceof Error ? err.message : String(err) }),
    );
  }

  /** Shows the address in the window; loads it again when it is already there. */
  async navigate(url: string): Promise<void> {
    if (this.connection && this.tab) {
      // The connection may end with the old page, before the answer.
      await this.connection.tell(this.tab, "navigateTo", { url, waitForLoad: false }).catch(() => undefined);
    }
  }

  /** The proxy is at work and must not be disturbed until it reports the runtime ready. */
  runtimeSeen(): void {
    this.runtimeAnnounced = true;
  }

  /** Another page may be there, or none any more. */
  pageGone(): void {
    this.pageReplaced = true;
    this.connection?.close();
  }

  dispose(): void {
    this.ended = true;
    this.runtimeFound();
    this.connection?.close();
  }

  private async answer(command: string, args: Record<string, unknown>): Promise<object> {
    switch (command) {
      case "initialize":
        return { supportsConfigurationDoneRequest: true, supportsConditionalBreakpoints: true, supportsEvaluateForHovers: true, supportsRestartRequest: true };
      case "attach":
      case "launch":
        await this.connect();
        this.event("initialized");
        return {};
      case "configurationDone":
        this.setReady();
        return {};
      case "setBreakpoints":
        return { breakpoints: await this.setBreakpoints(args) };
      case "threads":
        return { threads: [{ id: THREAD_ID, name: "Browser" }] };
      case "stackTrace":
        return this.stackTrace(args);
      case "scopes":
        return { scopes: [{ name: "Locals", variablesReference: this.reference(this.frames[args.frameId as number]?.actor ?? "", true), expensive: false }] };
      case "variables":
        return { variables: await this.variables(args.variablesReference as number) };
      case "evaluate":
        return this.evaluate(args);
      case "continue":
        await this.resume();
        return { allThreadsContinued: true };
      case "next":
        await this.resume("next");
        return {};
      case "stepIn":
        await this.resume("step");
        return {};
      case "stepOut":
        await this.resume("finish");
        return {};
      case "restart":
        // F5 starts the program again; see trackBrowser in browserCoordinator.ts.
        return {};
      case "pause":
        throw new Error("In this browser the program only stops at breakpoints.");
      case "disconnect":
        if (this.frames.length > 0) {
          await this.resume().catch(() => undefined);
        }
        this.dispose();
        return {};
      default:
        return {};
    }
  }

  // --- Connection ---------------------------------------------------------------------------

  private async connect(timeout = CONNECT_TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeout;
    for (;;) {
      try {
        await this.connectOnce();
        return;
      } catch (err) {
        this.connection?.close();
        this.connection = undefined;
        // The browser may still be starting.
        if (this.ended || Date.now() > deadline) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  private async connectOnce(): Promise<void> {
    const socket = net.connect(this.port, "127.0.0.1");
    const connection = new RdpConnection(
      socket,
      (packet) => this.onEvent(packet),
      () => {
        if (this.connection === connection && this.tab) {
          void this.reconnect();
        }
      },
    );
    this.connection = connection;
    this.runtimeAnnounced = false;
    const timeout = setTimeout(() => connection.close(), 2_000);
    try {
      const tab = selectedTab((await connection.ask("root", "listTabs", "tabs")).tabs)?.actor;
      if (!tab) {
        throw new Error("The browser has no page yet.");
      }
      const watcher = (await connection.ask(tab, "getWatcher", "actor", { isServerTargetSwitchingEnabled: true, isPopupDebuggingEnabled: false })).actor as string;
      await connection.tell(watcher, "watchTargets", { targetType: "frame" });
      await connection.tell(watcher, "watchResources", { resourceTypes: ["thread-state", "source", "console-message"] });
      this.tab = tab;
      this.connectedAt = Date.now();
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Every page needs a connection of its own (see browserBridge.ts), and the proxy may give one up. */
  private async reconnect(): Promise<void> {
    this.connection = undefined;
    this.target = undefined;
    this.runtimeFound();
    if (this.frames.length > 0) {
      this.stopped([]);
      this.event("continued", { threadId: THREAD_ID, allThreadsContinued: true });
    }
    // Reloading often is no failure; a proxy that gives up again and again is.
    this.reconnects = this.pageReplaced || Date.now() - this.connectedAt >= STABLE_MS ? 0 : this.reconnects + 1;
    this.pageReplaced = false;
    if (!this.ended && this.reconnects < MAX_RECONNECTS) {
      try {
        await this.connect(RECONNECT_TIMEOUT_MS);
        return;
      } catch {
        // The browser is gone.
      }
    }
    if (!this.ended) {
      this.log("The connection to the browser is lost; C# breakpoints work again after a restart.");
    }
    this.end();
  }

  private onEvent(packet: RdpPacket): void {
    switch (packet.type) {
      case "target-available-form":
        this.onTarget(packet.target as Target & { isTopLevelTarget?: boolean });
        break;
      case "resource-available-form":
        for (const { actor, url, dotNetUrl } of (packet.resources ?? []) as { actor: string; url: string; dotNetUrl?: string }[]) {
          if (dotNetUrl !== undefined) {
            this.onSource(actor, url);
          }
        }
        break;
      case "newSource": {
        const { actor, url, dotNetUrl } = packet.source as { actor: string; url: string; dotNetUrl?: string };
        if (dotNetUrl !== undefined) {
          this.onSource(actor, url);
        }
        break;
      }
      case "Mono.runtimeReady":
        this.log("The .NET runtime of the page is ready.");
        this.runtimeReady = true;
        break;
      case "paused":
        void this.onPaused(packet).catch((err: unknown) => this.log(`Pause: ${String(err)}`));
        break;
    }
  }

  /** A page was loaded; the runtime in it starts from scratch. */
  private onTarget(target: Target & { isTopLevelTarget?: boolean }): void {
    if (target.isTopLevelTarget === false) {
      return;
    }
    this.target = target;
    this.runtimeReady = false;
    this.sources.clear();
    this.sourceActors.clear();
    this.stopped([]);
    this.runtimeFound();
    if (target.url === "about:blank") {
      return;
    }
    let waiting = true;
    this.runtime = new Promise((resolve) => {
      this.runtimeFound = () => {
        waiting = false;
        resolve();
      };
    });
    void this.findRuntime(target, () => waiting);
  }

  /** The proxy looks for the runtime when the page is new, and then only when it is asked something. */
  private async findRuntime(target: Target, waiting: () => boolean): Promise<void> {
    const { connection } = this;
    try {
      for (let attempt = 0; attempt < ATTACH_ATTEMPTS && waiting(); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, ATTACH_INTERVAL_MS));
        if (this.runtimeReady && waiting()) {
          await this.placeAll();
          this.runtimeFound();
        } else if (!this.runtimeAnnounced && waiting()) {
          await connection?.tell(target.threadActor, "attach", { options: {} });
        }
      }
    } catch (err) {
      if (waiting() && this.connection === connection) {
        this.log(`Page: ${String(err)}`);
        connection?.close();
      }
    }
  }

  // --- Breakpoints --------------------------------------------------------------------------

  private onSource(actor: string, url: string): void {
    if (!url.startsWith("file:")) {
      return;
    }
    const file = fileURLToPath(url);
    this.sourceActors.set(actor, file);
    const key = fileKey(file);
    this.sources.set(key, url);
    if (this.runtimeReady) {
      // An assembly the page loaded later.
      for (const breakpoint of this.breakpoints.get(key) ?? []) {
        void this.place(url, breakpoint);
      }
    }
  }

  private async setBreakpoints(args: Record<string, unknown>): Promise<object[]> {
    const file = (args.source as { path?: string } | undefined)?.path;
    if (!file) {
      return [];
    }
    const key = fileKey(file);
    const url = this.sources.get(key);
    const before = this.breakpoints.get(key) ?? [];
    const wanted = (args.breakpoints ?? []) as { line: number; condition?: string }[];
    const now = wanted.map(({ line, condition }): Breakpoint => {
      const known = before.find((breakpoint) => breakpoint.line === line && breakpoint.condition === condition);
      return known ?? { id: this.nextBreakpoint++, line, condition, verified: false };
    });
    this.breakpoints.set(key, now);
    if (url && this.connection && this.target && this.runtimeReady) {
      for (const { line } of before.filter((breakpoint) => !now.includes(breakpoint))) {
        await this.connection.tell(this.target.threadActor, "removeBreakpoint", { location: { sourceUrl: url, line, column: 0 } });
      }
      await Promise.all(now.filter((breakpoint) => !breakpoint.verified).map((breakpoint) => this.place(url, breakpoint)));
    }
    return now.map(({ id, line, verified }) => ({ id, line, verified }));
  }

  private async place(url: string, breakpoint: Breakpoint): Promise<void> {
    const { connection, target } = this;
    if (!connection || !target) {
      return;
    }
    const { id, line, condition } = breakpoint;
    // The answer comes from the browser, which cannot tell whether the line has code.
    await connection
      .tell(target.threadActor, "setBreakpoint", { location: { sourceUrl: url, line, column: 0 }, options: condition ? { condition } : {} })
      .catch((err: unknown) => this.log(`Breakpoint: ${String(err)}`));
    if (!breakpoint.verified) {
      breakpoint.verified = true;
      this.event("breakpoint", { reason: "changed", breakpoint: { id, line, verified: true } });
    }
  }

  // --- Running and stopping -----------------------------------------------------------------

  private async onPaused(packet: RdpPacket): Promise<void> {
    const { connection, target } = this;
    if (!connection || !target) {
      return;
    }
    const name = (packet.frame as Frame | undefined)?.displayName ?? "";
    if (RUNTIME_READY.test(name)) {
      // Breakpoints set by then also hit in start-up code.
      await Promise.race([this.runtime, new Promise((resolve) => setTimeout(resolve, RUNTIME_TIMEOUT_MS))]);
    }
    if (!RUNTIME_STOP.test(name)) {
      await this.resume();
      return;
    }
    const { frames } = await connection.ask(target.threadActor, "frames", "frames", { start: 0, count: 1_000 });
    this.stopped(((frames ?? []) as Frame[]).filter((frame) => frame.actor.startsWith("dotnet:")));
    if (this.frames.length === 0) {
      await this.resume();
      return;
    }
    const reason = this.stepping ? "step" : "breakpoint";
    this.stepping = false;
    this.event("stopped", { reason, threadId: THREAD_ID, allThreadsStopped: true });
  }

  private async placeAll(): Promise<void> {
    for (const [key, url] of this.sources) {
      for (const breakpoint of this.breakpoints.get(key) ?? []) {
        await this.place(url, breakpoint);
      }
    }
  }

  private async resume(step?: "next" | "step" | "finish"): Promise<void> {
    this.stopped([]);
    this.stepping = step !== undefined;
    if (this.connection && this.target) {
      await this.connection.tell(this.target.threadActor, "resume", { resumeLimit: step ? { type: step } : null });
    }
  }

  private stopped(frames: Frame[]): void {
    this.frames = frames;
    this.references = [];
  }

  private stackTrace(args: Record<string, unknown>): object {
    const start = (args.startFrame as number | undefined) ?? 0;
    const levels = (args.levels as number | undefined) || this.frames.length;
    const stackFrames = this.frames.slice(start, start + levels).map((frame, index) => {
      const file = this.sourceActors.get(frame.where?.actor ?? "");
      return {
        id: start + index,
        name: frame.displayName ?? "",
        line: frame.where?.line ?? 0,
        column: (frame.where?.column ?? 0) + 1,
        source: file ? { name: file.split(/[\\/]/).pop(), path: file } : undefined,
      };
    });
    return { stackFrames, totalFrames: this.frames.length };
  }

  // --- Values -------------------------------------------------------------------------------

  private reference(actor: string, frame = false): number {
    return this.references.push({ actor, frame });
  }

  private async variables(reference: number): Promise<object[]> {
    const entry = this.references[reference - 1];
    if (!entry || !this.connection) {
      return [];
    }
    const packet = entry.frame
      ? await this.connection.ask(entry.actor, "getEnvironment", "bindings")
      : await this.connection.ask(entry.actor, "prototypeAndProperties", "ownProperties");
    const values = entry.frame
      ? (packet.bindings as { variables?: Record<string, { value: RdpValue }> } | undefined)?.variables
      : (packet.ownProperties as Record<string, { value: RdpValue }> | undefined);
    return Object.entries(values ?? {}).map(([name, { value }]) => ({ name, ...this.shown(value) }));
  }

  private shown(value: RdpValue): { value: string; variablesReference: number } {
    const actor = expandable(value);
    return { value: displayValue(value), variablesReference: actor ? this.reference(actor) : 0 };
  }

  private async evaluate(args: Record<string, unknown>): Promise<object> {
    if (this.frames.length === 0 || !this.connection || !this.target) {
      throw new Error("Expressions can be evaluated while the program is stopped.");
    }
    if (((args.frameId as number | undefined) ?? 0) !== 0) {
      throw new Error("In this browser, expressions can only be evaluated in the top frame.");
    }
    const answer = await this.connection.ask(this.target.consoleActor, "evaluateJSAsync", "hasException", { text: args.expression });
    if (answer.hasException) {
      const exception = answer.exception as { preview?: { message?: string } } | undefined;
      throw new Error(exception?.preview?.message ?? "The expression could not be evaluated.");
    }
    const { value, variablesReference } = this.shown(answer.result as RdpValue);
    return { result: value, variablesReference };
  }

  // --- Messages to VS Code ------------------------------------------------------------------

  private end(): void {
    if (!this.ended) {
      this.dispose();
      this.event("terminated");
    }
  }

  private respond(request: DapRequest, success: boolean, rest: object): void {
    this.send({ seq: ++this.seq, type: "response", request_seq: request.seq, command: request.command, success, ...rest });
  }

  private event(event: string, body: object = {}): void {
    this.send({ seq: ++this.seq, type: "event", event, body });
  }
}

/** The compiler writes real paths; VS Code may use one through a link, and drives in lower case. */
function fileKey(file: string): string {
  let real = file;
  try {
    real = realpathSync.native(file);
  } catch {
    // A file that is only known to the program.
  }
  return process.platform === "linux" ? real : real.toLowerCase();
}
