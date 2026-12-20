// When the debug adapter's process has really finished talking. Kept free of `vscode` so it can be
// unit-tested.

/** How long to wait for the pipes to close after the process exited before giving up on them. */
export const PIPES_CLOSE_GRACE_MS = 2_000;

/** The part of a `ChildProcess` this needs. */
export interface AdapterProcess {
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: "close", listener: () => void): unknown;
}

/**
 * Calls `onEnd` once the adapter process exited *and* everything it wrote has been read.
 *
 * `exit` alone is too early: Node may report it while the last output is still in the pipe (on
 * Windows the exit and the pipe data arrive by separate routes). Ending the session there loses the
 * program's last lines and the `exited`/`terminated` events behind them. `close` comes after both the
 * exit and the end of every pipe. Should a pipe stay open (something inherited it), the session still
 * ends `graceMs` after the exit.
 */
export function onAdapterProcessEnd(
  child: AdapterProcess,
  onEnd: (code: number | null, signal: NodeJS.Signals | null) => void,
  graceMs: number = PIPES_CLOSE_GRACE_MS,
): void {
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;
  const end = (): void => {
    if (ended) {
      return;
    }
    ended = true;
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    onEnd(exitCode, exitSignal);
  };
  child.on("exit", (code, signal) => {
    exitCode = code;
    exitSignal = signal;
    timer = setTimeout(end, graceMs);
  });
  child.on("close", end);
}
