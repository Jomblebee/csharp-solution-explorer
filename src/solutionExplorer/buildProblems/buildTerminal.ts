// Runs the tree's Build/Rebuild/Test/Restore/Clean in a terminal the extension drives itself (a
// pseudoterminal) instead of typing into a shell. That is what lets the build's output reach the
// Problems panel — a shell terminal's output cannot be read — and it passes the arguments to
// `dotnet` directly, so paths with spaces or quotes need no shell-specific escaping.
import { ChildProcess, spawn } from "node:child_process";
import * as vscode from "vscode";
import { msbuildEnv } from "../../shared/msbuild.js";
import { detachedSpawnOptions, killTree } from "../../shared/killProcess.js";
import { buildProblemsEnabled, describeCounts, reportBuildProblems } from "./buildProblems.js";
import { showErrorListOrProblems } from "../../errorList/errorListView.js";
import { count } from "../../shared/perfStats.js";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const GREEN = "\x1b[32m";
const DIM = "\x1b[2m";

const ERROR_LINE = /:\s*error(?:\s+[A-Za-z]+\d+)?\s*:/;
const WARNING_LINE = /:\s*warning(?:\s+[A-Za-z]+\d+)?\s*:/;

export interface DotnetTerminalRun {
  /** `dotnet` arguments, e.g. `["build", "/src/App/App.csproj", "-c", "Debug"]`. */
  args: string[];
  /** Whether this run's errors and warnings replace the ones in the Problems panel. */
  reportProblems: boolean;
}

const terminals = new Map<string, BuildTerminal>();

/** Runs `dotnet <args>` in the terminal called `name`, reusing it while it is open. */
export function runDotnetInTerminal(name: string, run: DotnetTerminalRun): void {
  let terminal = terminals.get(name);
  if (!terminal) {
    terminal = new BuildTerminal(name, () => terminals.delete(name));
    terminals.set(name, terminal);
  }
  terminal.run(run);
}

/**
 * Quotes an argument for the echoed command line only; nothing is executed through a shell. A path
 * with spaces is shown as typed; one containing a double quote is shown JSON-escaped, which keeps
 * the line unambiguous without doubling the backslashes of every Windows path.
 */
function displayArg(arg: string): string {
  if (!/[\s"']/.test(arg)) {
    return arg;
  }
  return arg.includes('"') ? JSON.stringify(arg) : `"${arg}"`;
}

class BuildTerminal implements vscode.Pseudoterminal {
  private readonly writeEmitter = new vscode.EventEmitter<string>();
  private readonly closeEmitter = new vscode.EventEmitter<void>();
  readonly onDidWrite = this.writeEmitter.event;
  readonly onDidClose = this.closeEmitter.event;

  private readonly terminal: vscode.Terminal;
  private opened = false;
  private pending = "";
  private child: ChildProcess | undefined;

  constructor(
    name: string,
    private readonly onDisposed: () => void,
  ) {
    this.terminal = vscode.window.createTerminal({ name, pty: this, iconPath: new vscode.ThemeIcon("tools") });
  }

  open(): void {
    this.opened = true;
    if (this.pending) {
      this.writeEmitter.fire(this.pending);
      this.pending = "";
    }
  }

  close(): void {
    this.stop();
    this.onDisposed();
  }

  /** Ctrl+C stops the running command, as in a shell. */
  handleInput(data: string): void {
    if (data === "\x03" && this.child) {
      this.write(`${DIM}^C${RESET}\n`);
      this.stop();
    }
  }

  run({ args, reportProblems }: DotnetTerminalRun): void {
    this.terminal.show(true);
    if (this.child) {
      this.write(`${DIM}Stopped the previous command.${RESET}\n`);
      this.stop();
    }
    this.write(`\n${BOLD}> dotnet ${args.map(displayArg).join(" ")}${RESET}\n`);

    let child: ChildProcess;
    try {
      child = spawn("dotnet", args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: msbuildEnv(),
        ...detachedSpawnOptions,
      });
    } catch (err) {
      this.write(`${RED}${err instanceof Error ? err.message : String(err)}${RESET}\n`);
      return;
    }
    this.child = child;

    let output = "";
    let rest = "";
    const onData = (chunk: Buffer): void => {
      const text = chunk.toString("utf8");
      output += text;
      const lines = (rest + text).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        this.writeLine(line.replace(/\r$/, ""));
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);

    child.on("error", (err) => {
      if (this.child !== child) {
        return;
      }
      this.child = undefined;
      const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
      this.write(
        `${RED}${missing ? "The 'dotnet' CLI was not found on PATH. Install the .NET SDK." : err.message}${RESET}\n`,
      );
    });
    child.on("close", (code) => {
      if (rest) {
        this.writeLine(rest);
      }
      if (this.child !== child) {
        return; // stopped or superseded; its partial output must not replace the problems
      }
      this.child = undefined;
      this.finish(code, output, reportProblems);
    });
  }

  private finish(code: number | null, output: string, reportProblems: boolean): void {
    count("Build: finished");
    const ok = code === 0;
    const status = ok ? `${GREEN}Succeeded${RESET}` : `${RED}Failed (exit code ${code ?? "?"})${RESET}`;
    if (!reportProblems) {
      this.write(`${BOLD}${status}${RESET}\n`);
      return;
    }
    const counts = reportBuildProblems(output);
    const where = buildProblemsEnabled() && counts.errors + counts.warnings > 0 ? " — see the Error List" : "";
    this.write(`${BOLD}${status}${RESET}: ${describeCounts(counts)}${where}\n`);
    if (counts.errors > 0 && buildProblemsEnabled()) {
      // Like Visual Studio opening the Error List when a build fails.
      showErrorListOrProblems();
    }
  }

  private stop(): void {
    const child = this.child;
    this.child = undefined;
    if (child) {
      killTree(child);
    }
  }

  private writeLine(line: string): void {
    const color = ERROR_LINE.test(line) ? RED : WARNING_LINE.test(line) ? YELLOW : "";
    this.write(color ? `${color}${line}${RESET}\n` : `${line}\n`);
  }

  private write(text: string): void {
    const normalized = text.replace(/\r?\n/g, "\r\n");
    if (this.opened) {
      this.writeEmitter.fire(normalized);
    } else {
      this.pending += normalized;
    }
  }
}
