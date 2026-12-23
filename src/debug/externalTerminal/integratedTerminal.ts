// The VS Code integrated terminal host for the spawn-then-attach debug flow, plus the pool that
// keeps those terminals from piling up. See attachTerminal.ts for the orchestration around it.

import * as vscode from "vscode";
import { msbuildNodeEnv } from "../../shared/msbuild.js";
import { TerminalPool } from "./terminalPool.js";

const pool = new TerminalPool<vscode.Terminal>();

/**
 * Runs `command` in a VS Code *integrated* terminal (a real pty, so a program spawned there can read
 * interactive input — unlike netcoredbg's Debug Console). Mirrors `runInExternalTerminal` but hosted
 * inside the editor.
 *
 * Reuses the terminal named `name` when its previous session has ended, so debugging the same project
 * ten times leaves one terminal rather than ten. Its scrollback is deliberately kept: the previous
 * run's output stays readable above the new one. A busy terminal is never reused — concurrent
 * sessions each get their own.
 *
 * A reused terminal keeps the `cwd` it was created with, which does not matter: the wrapper script
 * `cd`s itself as its first statement. Passing `cwd` on creation only makes the prompt correct if the
 * script is slow to start. `command` is a full `bash <script>` / `powershell -File <script>` line, so
 * it runs correctly regardless of the user's default shell.
 */
export function runInIntegratedTerminal(name: string, cwd: string, command: string): void {
  let reused = true;
  const terminal = pool.acquire(name, () => {
    reused = false;
    return vscode.window.createTerminal({ name, cwd, env: msbuildNodeEnv() });
  });
  terminal.show();
  if (reused) {
    // Something half typed at the prompt would become part of the command: Ctrl+U clears the line in
    // bash and zsh, Escape in PowerShell and cmd.
    terminal.sendText(process.platform === "win32" ? "\u001b" : "\u0015", false);
  }
  terminal.sendText(command);
}

/** Hands the terminal back for reuse once its debug session is over — see `TerminalPool.release`. */
export function releaseDebugTerminal(name: string | undefined): void {
  pool.release(name);
}

/** Drops a terminal the user closed by hand. Wire to `vscode.window.onDidCloseTerminal`. */
export function forgetDebugTerminal(terminal: vscode.Terminal): void {
  pool.forget(terminal);
}

/** Closes every debug terminal this extension opened. Wire into `context.subscriptions`. */
export function disposeDebugTerminals(): void {
  pool.dispose();
}
