// Sits between VS Code and netcoredbg instead of letting VS Code spawn the adapter directly, so
// several kinds of messages can be rewritten or synthesized:
//  - `threads` responses on the way back (see `threadNames.ts`);
//  - for the external-terminal flow (`externalAttach` set), the outgoing `launch` request is rewired
//    into a real `attach` before netcoredbg ever sees it, and the matching response rewired back to
//    look like a `launch` response — see `buildExternalAttachConfig`'s doc comment in debugConfig.ts
//    for why the request is disguised as `launch` in the first place (VS Code's debug toolbar);
//  - for that same flow, an outgoing `disconnect` with no explicit `terminateDebuggee` gets one
//    forced to `true`, so Stop kills the process we spawned instead of merely detaching;
//  - also for that flow, `externalAttach.preSessionLog` (the build/spawn status lines that happened
//    before this adapter existed to send anything) is replayed as synthetic `output` events once the
//    session's Debug Console exists, followed by a live "Debugger attached." once the real attach
//    response comes back — otherwise none of that would ever be visible anywhere but the "C# Debugger"
//    output channel, since `internalConsoleOptions` only controls the Debug Console's *visibility*,
//    not what ends up in it.
//  - also for that flow, a failing `configurationDone` is retried transparently (see
//    `retryConfigurationDone`) instead of being forwarded straight through — attach can complete
//    before the target's CoreCLR debug pipe is actually ready for it, which netcoredbg surfaces as a
//    `configurationDone` failure carrying a native HRESULT.
//  - for every program this extension started (see `ownsRestart`), `restart` is offered and answered here: the session
//    ends and F5 runs again, with its build. Left to VS Code, a restart would run the old build, and
//    for the external-terminal flow attach to the process id it has just ended.
//  - for a program netcoredbg launches itself, a failing `configurationDone` means that it did not start within
//    netcoredbg's five seconds. netcoredbg leaves it behind, so it is ended here and F5 runs once more
//    (see `startFailed`).
//  - for Ctrl+F5 (`externalAttach.withoutDebugging`), whatever still stops the program, such as
//    `Debugger.Break()` or an unhandled exception, is continued at once and never reaches VS Code.
// Everything else is forwarded byte-for-byte; this is a pipe, not a protocol implementation.

import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import * as vscode from "vscode";
import { onAdapterProcessEnd } from "./adapterProcessEnd.js";
import { childrenOf } from "./childProcesses.js";
import { DapMessageParser, encodeDapMessage } from "./dapFraming.js";
import { startFailureMessage } from "./netcoredbgPackage.js";
import { CommReader, DapThread, nameThreads, readCommFromProc } from "./threadNames.js";

/** Silent, automatic attempts before the first Retry/Abort prompt. */
const CONFIGURATION_DONE_AUTO_RETRIES = 5;
const CONFIGURATION_DONE_RETRY_DELAY_MS = 400;

export const SLOW_START_MESSAGE =
  "The program needed more than 5 seconds to start, and the debugger does not wait longer. Start it again, or set " +
  "'csharpSolutionExplorer.debug.f5Console' to a terminal, where F5 waits longer.";

export interface ExternalAttach {
  processId: number;
  program?: string;
  /** Ctrl+F5: attached only so that Stop and Restart work; the program must never stand still. */
  withoutDebugging?: boolean;
  /** Status lines from before this adapter existed, replayed into the Debug Console once it does. */
  preSessionLog?: string[];
}

interface RestartRequest {
  seq: number;
  /** VS Code sends the configuration, resolved again if launch.json has changed. */
  arguments?: { arguments?: vscode.DebugConfiguration };
}

export class NetcoredbgProxyAdapter implements vscode.DebugAdapter {
  private readonly emitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  private readonly parser = new DapMessageParser();
  private readonly child: ChildProcessWithoutNullStreams;
  /** Mirrors netcoredbg's numbering so a synthetic event cannot collide with one of its own. */
  private highestSeq = 0;
  private stopped = false;
  /** Whether netcoredbg has sent anything; if it ends before that, it never started. */
  private answered = false;
  private startError = "";
  /** `seq` of the disguised `launch` request, while its real `attach` response is still pending. */
  private pendingLaunchSeq: number | undefined;
  /** `seq` VS Code's original `configurationDone` request used — every retry's response gets rewired back to it. */
  private configurationDoneOriginalSeq: number | undefined;
  /** `seq` of the `configurationDone` currently in flight to netcoredbg (the original, or the latest retry). */
  private configurationDonePendingSeq: number | undefined;
  private configurationDoneAttempts = 0;
  /** `seq` of our own `disconnect` for a restart; VS Code did not send it and must not see the answer. */
  private restartDisconnectSeq: number | undefined;

  /** `seq` of our own `continue` requests, whose answers VS Code must not see either. */
  private readonly continueSeqs = new Set<number>();

  readonly onDidSendMessage = this.emitter.event;

  constructor(
    command: string,
    args: string[],
    private readonly output: vscode.OutputChannel,
    private readonly externalAttach: ExternalAttach | undefined = undefined,
    /** Starts the program again once this session has ended; absent when that is not ours (see ownsRestart). */
    private readonly onRestart: ((config?: vscode.DebugConfiguration) => void) | undefined = undefined,
    /** Starts the program again when it started too slowly; absent when it may not, or already did. */
    private readonly onSlowStart: (() => void) | undefined = undefined,
    private readonly readComm: CommReader = readCommFromProc,
  ) {
    this.child = spawn(command, args, { stdio: "pipe" });
    this.child.stdout.on("data", (chunk: Buffer) => this.receive(chunk));
    this.child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (!this.answered) {
        this.startError += text;
      }
      this.output.append(text);
    });
    this.child.on("error", (err) => {
      this.output.appendLine(`Debug adapter failed to start: ${err.message}`);
      this.reportStartFailure(err.message);
      this.terminate();
    });
    onAdapterProcessEnd(this.child, (code, signal) => {
      this.output.appendLine(`Debug adapter exited (code ${code ?? "none"}, signal ${signal ?? "none"}).`);
      this.reportStartFailure(this.startError);
      // VS Code cannot see the process die behind an inline adapter, so the session has to be ended
      // explicitly — otherwise the debug toolbar hangs around forever.
      this.terminate();
    });

    if (this.externalAttach?.preSessionLog?.length) {
      // Deferred to a macrotask: fired synchronously here, this.emitter would have no listener yet —
      // VS Code only subscribes to `onDidSendMessage` after `createDebugAdapterDescriptor`'s promise
      // (which constructs this adapter) resolves, and that subscription itself runs as a microtask
      // continuation. `setImmediate` always drains after those, so the listener is reliably attached
      // by the time this runs.
      const lines = this.externalAttach.preSessionLog;
      setImmediate(() => {
        for (const line of lines) {
          this.emitter.fire(this.outputEvent(line));
        }
      });
    }
  }

  handleMessage(message: vscode.DebugProtocolMessage): void {
    if (this.stopped) {
      return;
    }
    if (this.onRestart && (message as { command?: string }).command === "restart") {
      this.restart(message as RestartRequest, this.onRestart);
      return;
    }
    this.child.stdin.write(encodeDapMessage(this.rewriteOutgoing(message)));
  }

  private restart(request: RestartRequest, onRestart: (config?: vscode.DebugConfiguration) => void): void {
    this.emitter.fire({
      seq: ++this.highestSeq,
      type: "response",
      request_seq: request.seq,
      command: "restart",
      success: true,
    } as vscode.DebugProtocolMessage);
    onRestart(request.arguments?.arguments);
    // Above VS Code's numbers as well, or its own requests could get our answer.
    this.restartDisconnectSeq = this.highestSeq = Math.max(this.highestSeq, request.seq) + 1_000;
    this.child.stdin.write(
      encodeDapMessage({
        seq: this.restartDisconnectSeq,
        type: "request",
        command: "disconnect",
        arguments: { terminateDebuggee: true },
      } as vscode.DebugProtocolMessage),
    );
  }

  dispose(): void {
    this.stopped = true;
    if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill();
    }
    this.emitter.dispose();
  }

  private receive(chunk: Buffer): void {
    const { messages, errors } = this.parser.append(chunk);
    this.answered ||= messages.length > 0;
    for (const error of errors) {
      this.output.appendLine(`Debug adapter protocol error: ${error}`);
    }
    for (const message of messages) {
      this.trackSeq(message);
      const rewritten = this.rewrite(message);
      // `undefined`: not for VS Code, e.g. a failing `configurationDone` response intercepted for a
      // retry (see `retryConfigurationDone`), which it must not see until that resolves.
      if (rewritten !== undefined) {
        this.emitter.fire(rewritten as vscode.DebugProtocolMessage);
      }
    }
  }

  /**
   * Forces `terminateDebuggee: true` on an outgoing `disconnect` request for a session that owns its
   * process. VS Code defaults an `attach`-shaped session's Stop button to detaching (leaving the
   * process running) rather than terminating it — reasonable for attaching to something you don't
   * own, wrong for the external-terminal flow, which spawned the process itself. Only fills the field
   * in when absent, so an explicit choice (e.g. VS Code's own "Disconnect" action) still wins.
   *
   * Also rewrites the disguised `launch` request into the real `attach` netcoredbg needs — see this
   * file's header comment.
   */
  private rewriteOutgoing(message: vscode.DebugProtocolMessage): vscode.DebugProtocolMessage {
    if (!this.externalAttach) {
      return message;
    }
    const candidate = message as { seq?: unknown; type?: unknown; command?: unknown; arguments?: Record<string, unknown> };

    if (candidate.type === "request" && candidate.command === "launch") {
      this.pendingLaunchSeq = typeof candidate.seq === "number" ? candidate.seq : undefined;
      return {
        ...candidate,
        command: "attach",
        arguments: { processId: this.externalAttach.processId, program: this.externalAttach.program },
      } as vscode.DebugProtocolMessage;
    }

    if (candidate.type === "request" && candidate.command === "disconnect" && candidate.arguments?.terminateDebuggee === undefined) {
      return { ...candidate, arguments: { ...candidate.arguments, terminateDebuggee: true } } as vscode.DebugProtocolMessage;
    }

    if (candidate.type === "request" && candidate.command === "configurationDone") {
      const seq = typeof candidate.seq === "number" ? candidate.seq : undefined;
      this.configurationDoneOriginalSeq = seq;
      this.configurationDonePendingSeq = seq;
      this.configurationDoneAttempts = 0;
    }

    return message;
  }

  /** Threads get readable names; the disguised launch's response is rewired back from `attach`. */
  private rewrite(message: unknown): unknown {
    if (typeof message !== "object" || message === null) {
      return message;
    }
    const candidate = message as {
      type?: unknown;
      command?: unknown;
      event?: unknown;
      request_seq?: unknown;
      success?: unknown;
      message?: unknown;
      body?: { threads?: unknown; threadId?: unknown };
    };

    if (this.externalAttach?.withoutDebugging) {
      if (candidate.type === "event" && candidate.event === "stopped") {
        this.continueProgram(candidate.body?.threadId);
        return undefined;
      }
      if (candidate.type === "response" && this.continueSeqs.delete(candidate.request_seq as number)) {
        return undefined;
      }
    }

    if (candidate.type === "response" && this.onRestart) {
      if (candidate.command === "initialize") {
        return { ...candidate, body: { ...candidate.body, supportsRestartRequest: true } };
      }
      if (this.restartDisconnectSeq !== undefined && candidate.request_seq === this.restartDisconnectSeq) {
        return undefined;
      }
    }

    if (
      this.externalAttach &&
      this.configurationDonePendingSeq !== undefined &&
      candidate.type === "response" &&
      candidate.command === "configurationDone" &&
      candidate.request_seq === this.configurationDonePendingSeq
    ) {
      if (candidate.success !== false) {
        this.configurationDonePendingSeq = undefined;
        return { ...candidate, request_seq: this.configurationDoneOriginalSeq };
      }
      void this.retryConfigurationDone(candidate.message);
      return undefined;
    }

    if (
      !this.externalAttach &&
      candidate.type === "response" &&
      candidate.command === "configurationDone" &&
      candidate.success === false
    ) {
      void this.startFailed(message as vscode.DebugProtocolMessage);
      return undefined;
    }

    if (
      this.pendingLaunchSeq !== undefined &&
      candidate.type === "response" &&
      candidate.command === "attach" &&
      candidate.request_seq === this.pendingLaunchSeq
    ) {
      this.pendingLaunchSeq = undefined;
      // A side effect inside an otherwise-pure rewrite, deliberately: this is the first point at
      // which the real attach outcome is known, and firing here (before returning the rewritten
      // response below) puts the status line ahead of it in the Debug Console, matching reading order.
      this.emitter.fire(
        this.outputEvent(
          candidate.success === false ? `Debugger attach failed: ${String(candidate.message ?? "unknown error")}` : "Debugger attached.",
        ),
      );
      return { ...candidate, command: "launch" };
    }

    if (candidate.type !== "response" || candidate.command !== "threads" || !Array.isArray(candidate.body?.threads)) {
      return message;
    }
    return {
      ...candidate,
      body: { ...candidate.body, threads: nameThreads(candidate.body.threads as DapThread[], this.readComm) },
    };
  }

  /**
   * netcoredbg gives a program five seconds until .NET runs in it. A program that still runs was only
   * slow, e.g. at its first start after a build; one that ended has said why itself.
   */
  private async startFailed(response: vscode.DebugProtocolMessage): Promise<void> {
    const programs = this.child.pid === undefined ? [] : await childrenOf(this.child.pid);
    for (const pid of programs) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It has just ended by itself.
      }
    }
    if (this.stopped) {
      return;
    }
    if (programs.length === 0) {
      this.emitter.fire(response);
    } else if (this.onSlowStart) {
      this.output.appendLine("The program needed more than 5 seconds to start; starting it once more.");
      this.onSlowStart();
      this.terminate();
    } else {
      this.output.appendLine(SLOW_START_MESSAGE);
      this.emitter.fire({ ...response, message: SLOW_START_MESSAGE } as vscode.DebugProtocolMessage);
    }
  }

  private continueProgram(threadId: unknown): void {
    const seq = ++this.highestSeq;
    this.continueSeqs.add(seq);
    this.child.stdin.write(
      encodeDapMessage({ seq, type: "request", command: "continue", arguments: { threadId } } as vscode.DebugProtocolMessage),
    );
  }

  /** A synthetic DAP `output` event for the Debug Console — see this file's header comment. */
  private outputEvent(text: string): vscode.DebugProtocolMessage {
    return {
      seq: ++this.highestSeq,
      type: "event",
      event: "output",
      body: { category: "console", output: text.endsWith("\n") ? text : `${text}\n` },
    } as vscode.DebugProtocolMessage;
  }

  /**
   * Retries a failing `configurationDone` a few times automatically — attach can complete before
   * CoreCLR's debug pipe is actually ready, so an immediate failure here is often transient rather
   * than fatal. Past `CONFIGURATION_DONE_AUTO_RETRIES`, prompts with Retry/Abort instead of letting
   * netcoredbg's raw native-HRESULT failure reach VS Code's own (far less actionable) error toast.
   */
  private async retryConfigurationDone(rawMessage: unknown): Promise<void> {
    const detail = typeof rawMessage === "string" ? rawMessage : "unknown error";
    this.configurationDoneAttempts++;
    if (this.configurationDoneAttempts <= CONFIGURATION_DONE_AUTO_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, CONFIGURATION_DONE_RETRY_DELAY_MS));
      this.resendConfigurationDone();
      return;
    }
    this.output.appendLine(`configurationDone failed after ${this.configurationDoneAttempts} attempts: ${detail}`);
    const choice = await vscode.window.showErrorMessage(
      `Attaching the debugger did not finish — the target process may still be starting up. (${detail})`,
      "Retry",
      "Abort",
    );
    if (this.stopped) {
      return; // The session ended (e.g. the process exited) while the prompt was open.
    }
    if (choice === "Retry") {
      this.configurationDoneAttempts = 0;
      this.resendConfigurationDone();
      return;
    }
    this.output.appendLine("Debugger attach abandoned after configurationDone kept failing.");
    this.configurationDonePendingSeq = undefined;
    this.terminate();
  }

  /** Sends a fresh `configurationDone` to netcoredbg under a new `seq`, tracked as the pending one. */
  private resendConfigurationDone(): void {
    if (this.stopped) {
      return;
    }
    const seq = ++this.highestSeq;
    this.configurationDonePendingSeq = seq;
    this.child.stdin.write(
      encodeDapMessage({ seq, type: "request", command: "configurationDone", arguments: {} } as vscode.DebugProtocolMessage),
    );
  }

  private trackSeq(message: unknown): void {
    const seq = (message as { seq?: unknown }).seq;
    if (typeof seq === "number" && seq > this.highestSeq) {
      this.highestSeq = seq;
    }
  }

  /** Without this the session just ends, with the loader's reason only in the output channel. */
  private reportStartFailure(reason: string): void {
    if (!this.stopped && !this.answered) {
      void vscode.window.showErrorMessage(startFailureMessage(reason, process.platform));
    }
  }

  private terminate(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.emitter.fire({ seq: ++this.highestSeq, type: "event", event: "terminated" } as vscode.DebugProtocolMessage);
  }
}
