// Parses and polls the pidfile a wrapper script (attachWrapperScript.ts) writes, and tells whether the
// program behind it is still there. No `vscode` import, so it stays unit-testable without an extension
// host (attachTerminal.ts, which does import `vscode` transitively, only wires this up to the spawn).

import * as fsp from "node:fs/promises";
import * as path from "node:path";

/** Only digits, so `"123abc"`/decimals/negatives are rejected rather than silently truncated. */
export function parsePidFileContents(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const pid = Number.parseInt(trimmed, 10);
  return pid > 0 ? pid : undefined;
}

/** The terminal ended before the program started, so a different one can take over. */
export class TerminalFailedError extends Error {}

/** `terminalFailure` tells why the terminal failed, once it has. */
export async function waitForPidFile(
  pidFilePath: string,
  timeoutMs: number,
  pollIntervalMs: number,
  terminalFailure: () => string | undefined = () => undefined,
): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // Asked before the file is read: a short program may end, and its terminal with it, in between.
    const failure = terminalFailure();
    try {
      const pid = parsePidFileContents(await fsp.readFile(pidFilePath, "utf8"));
      if (pid !== undefined) {
        return pid;
      }
    } catch {
      // Not written yet.
    }
    if (failure) {
      throw new TerminalFailedError(failure);
    }
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for the program to start in the external terminal.");
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
}

/**
 * The pid from the script's temp directory, which is then removed — with a pid or without one. Only
 * here: removed by the script, the pid of a program that ends at once would be gone before it is read.
 */
export async function takePid(
  pidFilePath: string,
  timeoutMs: number,
  pollIntervalMs: number,
  terminalFailure?: () => string | undefined,
): Promise<number> {
  try {
    return await waitForPidFile(pidFilePath, timeoutMs, pollIntervalMs, terminalFailure);
  } finally {
    await fsp.rm(path.dirname(pidFilePath), { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // There, but not ours to signal.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
