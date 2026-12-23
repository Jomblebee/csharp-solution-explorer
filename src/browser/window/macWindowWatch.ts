// Firefox and Ladybird keep running on macOS after their last window is closed, so the windows
// themselves are watched. The system's window list needs no permission for this.

import { spawn } from "node:child_process";

/**
 * Prints the ids of the process's ordinary windows twice a second, also of minimised ones and those on
 * another Space; those on the screen are marked with `!`. The second argument is optional: the name of
 * the processes that hold the browser's pages. Ladybird keeps a closed window in the system's list, where it
 * looks like a minimised one, but ends these processes.
 */
const SCRIPT = `
ObjC.import("CoreGraphics"); ObjC.import("Foundation");
const shell = Application.currentApplication();
shell.includeStandardAdditions = true;
function hasPages(pid, name) {
  const all = shell.doShellScript("/bin/ps -axww -o pid=,ppid=,comm=").split(/[\\r\\n]+/)
    .map((line) => /^\\s*(\\d+)\\s+(\\d+)\\s+(.*)$/.exec(line)).filter(Boolean);
  const own = new Set([pid]);
  for (let size = 0; size !== own.size; ) {
    size = own.size;
    all.filter((p) => own.has(Number(p[2]))).forEach((p) => own.add(Number(p[1])));
  }
  return all.some((p) => own.has(Number(p[1])) && p[3].split("/").pop() === name);
}
function run(argv) {
  const pid = Number(argv[0]);
  let hadPages = false;
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  for (;;) {
    const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(0, 0))) || [];
    const windows = list.filter((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === 0 && w.kCGWindowAlpha > 0
      && w.kCGWindowBounds.Width > 100 && w.kCGWindowBounds.Height > 100);
    let ids = windows.map((w) => w.kCGWindowNumber + (w.kCGWindowIsOnscreen ? "!" : "")).join(" ");
    const visible = windows.some((w) => w.kCGWindowIsOnscreen);
    if (argv[1] && !(visible && hadPages)) {
      const pages = hasPages(pid, argv[1]);
      hadPages = hadPages || pages;
      if (hadPages && !pages && !visible) ids = "";
    }
    out.writeData($.NSString.alloc.initWithUTF8String(ids + "\\n").dataUsingEncoding(4));
    delay(0.5);
  }
}`;

/**
 * Two lists in a row without a window of the browser, after there was one, mean closed. Only a window that
 * was on the screen once counts: macOS gives an app that comes to the front a hidden one of 500 × 500,
 * which stays when the browser's own windows are closed.
 */
export class WindowList {
  private readonly shown = new Set<string>();
  private empty = 0;
  private rest = "";

  /** Feed the script's output; true once the last window is gone. */
  push(output: string): boolean {
    const lines = (this.rest + output).split("\n");
    this.rest = lines.pop() ?? "";
    for (const line of lines) {
      const windows = line.split(" ").filter((window) => window !== "");
      for (const window of windows.filter((window) => window.endsWith("!"))) {
        this.shown.add(window.slice(0, -1));
      }
      if (windows.some((window) => this.shown.has(window.replace("!", "")))) {
        this.empty = 0;
      } else if (this.shown.size > 0 && ++this.empty >= 2) {
        return true;
      }
    }
    return false;
  }
}

/** Calls `onClosed` once, when the process has shown a window and has none any more. Returns how to stop watching. */
export function watchMacWindows(pid: number, pageProcess: string | undefined, onClosed: () => void): () => void {
  const windows = new WindowList();
  const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT, String(pid), ...(pageProcess ? [pageProcess] : [])], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const stop = (): void => {
    child.stdout.removeAllListeners("data");
    child.kill();
  };
  child.on("error", () => {});
  child.stdout.on("data", (chunk: Buffer) => {
    if (windows.push(chunk.toString("utf8"))) {
      stop();
      onClosed();
    }
  });
  return stop;
}
