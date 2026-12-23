// The debug session of a Blazor WebAssembly project that has no server of its own. Its C# runs in
// the browser, so netcoredbg has nothing to debug; the session runs the project's development
// server instead, which gives it an output, a Stop button and a Restart like every other program.

import { spawn, type ChildProcess } from "node:child_process";
import * as vscode from "vscode";
import { detachedSpawnOptions, killTree } from "../shared/killProcess.js";

export interface DevServerCommand {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

interface Request {
  seq: number;
  type: string;
  command: string;
  arguments?: { breakpoints?: unknown[]; arguments?: vscode.DebugConfiguration };
}

export class DevServerAdapter implements vscode.DebugAdapter {
  private readonly emitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  private seq = 0;
  private server: ChildProcess | undefined;
  private ended = false;

  readonly onDidSendMessage = this.emitter.event;

  constructor(
    private readonly options: DevServerCommand,
    /** Starts the program again once this session has ended; absent when VS Code does that. */
    private readonly onRestart: ((config?: vscode.DebugConfiguration) => void) | undefined,
  ) {}

  handleMessage(message: vscode.DebugProtocolMessage): void {
    const request = message as Request;
    if (request.type !== "request") {
      return;
    }
    switch (request.command) {
      case "initialize":
        this.respond(request, { supportsConfigurationDoneRequest: true, supportsRestartRequest: this.onRestart !== undefined });
        this.event("initialized");
        return;
      case "launch":
        this.start();
        this.respond(request);
        return;
      case "setBreakpoints":
        // The browser's debug session answers for them.
        this.respond(request, { breakpoints: (request.arguments?.breakpoints ?? []).map(() => ({ verified: false })) });
        return;
      case "threads":
        this.respond(request, { threads: [] });
        return;
      case "restart":
        this.respond(request);
        this.onRestart?.(request.arguments?.arguments);
        this.stop();
        return;
      case "disconnect":
        this.stop();
        this.respond(request);
        return;
      default:
        this.respond(request);
    }
  }

  dispose(): void {
    this.stop();
    this.emitter.dispose();
  }

  private start(): void {
    const { command, args, cwd, env } = this.options;
    const server = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      ...detachedSpawnOptions,
    });
    this.server = server;
    for (const category of ["stdout", "stderr"] as const) {
      server[category].setEncoding("utf8");
      server[category].on("data", (output: string) => this.event("output", { category, output }));
    }
    server.on("error", (err) => {
      this.event("output", { category: "stderr", output: `The development server did not start: ${err.message}\n` });
      this.end(1);
    });
    server.on("close", (code) => this.end(code ?? 0));
  }

  private stop(): void {
    if (this.server && this.server.exitCode === null && this.server.signalCode === null) {
      killTree(this.server);
    }
  }

  private end(exitCode: number): void {
    if (!this.ended) {
      this.ended = true;
      this.event("exited", { exitCode });
      this.event("terminated");
    }
  }

  private respond(request: Request, body: object = {}): void {
    this.send({ type: "response", request_seq: request.seq, command: request.command, success: true, body });
  }

  private event(event: string, body: object = {}): void {
    this.send({ type: "event", event, body });
  }

  private send(message: object): void {
    this.emitter.fire({ seq: ++this.seq, ...message } as vscode.DebugProtocolMessage);
  }
}
