// Safari runs once, with the user's everyday tabs, and offers no window of our own. macOS lets us
// script it, after asking the user once: F5 opens a new window and looks after that one only.

import { spawn } from "node:child_process";
import type { BrowserWindow } from "./browserWindow.js";

/** How long Safari may take to close a window, e.g. while a page asks whether to leave. */
const COMMAND_TIMEOUT_MS = 10_000;

/**
 * Opens the address in a new window and prints `window <id> <true when Safari was not running>`, or `tab`
 * when Safari made no new window. Then prints `open` twice a second, and `closed` at the end; the steady
 * output also ends this script when VS Code is gone. Asking a Safari that has quit would start it again.
 * The window is no measure by itself: it also counts as invisible while Safari is hidden.
 */
const OPEN = `
on run argv
  set started to application "Safari" is not running
  tell application "Safari"
    if started then launch
    set known to id of every window
    make new document with properties {URL:item 1 of argv}
    activate
    set own to missing value
    repeat 20 times
      set current to id of every window
      repeat with i from 1 to count current
        if known does not contain (item i of current) then set own to item i of current
      end repeat
      if own is not missing value then exit repeat
      delay 0.1
    end repeat
  end tell
  if own is missing value then
    log "tab"
    return
  end if
  log "window " & own & " " & started
  repeat
    delay 0.5
    if application "Safari" is not running then exit repeat
    try
      with timeout of 5 seconds
        tell application "Safari" to set isOpen to (exists window id own) and (count tabs of window id own) > 0
      end timeout
      if not isOpen then exit repeat
    on error number code
      if code is -1743 then return
      if code is -1728 or code is -1719 then exit repeat
    end try
    log "open"
  end repeat
  log "closed"
end run`;

/** Arguments: window id, start of the app's addresses, whether F5 started Safari. Tabs the user opened there stay. */
const CLOSE = `
on run argv
  set own to (item 1 of argv) as integer
  if application "Safari" is not running then return
  tell application "Safari"
    if exists window id own then
      set tabCount to count tabs of window id own
      if tabCount < 2 then
        close window id own
      else
        repeat with i from tabCount to 1 by -1
          try
            if URL of tab i of window id own starts with (item 2 of argv) then close tab i of window id own
          end try
        end repeat
      end if
    end if
    if item 3 of argv is "true" then
      delay 0.3
      if (count (windows whose visible is true)) is 0 then quit
    end if
  end tell
end run`;

/** Arguments: window id, start of the app's addresses. */
const RELOAD = `
on run argv
  set own to (item 1 of argv) as integer
  if application "Safari" is not running then return
  tell application "Safari"
    repeat with i from 1 to count tabs of window id own
      set address to URL of tab i of window id own
      if address starts with (item 2 of argv) then
        set URL of tab i of window id own to address
        return
      end if
    end repeat
  end tell
end run`;

export type SafariMessage = { type: "window"; id: string; started: boolean } | { type: "tab" } | { type: "closed" };

/** Splits the output of the opening script into messages. */
export class SafariOutput {
  private rest = "";

  push(output: string): SafariMessage[] {
    const lines = (this.rest + output).split("\n");
    this.rest = lines.pop() ?? "";
    return lines.flatMap((line): SafariMessage[] => {
      const window = /^window (\d+) (true|false)$/.exec(line);
      if (window) {
        return [{ type: "window", id: window[1], started: window[2] === "true" }];
      }
      return line === "tab" || line === "closed" ? [{ type: line }] : [];
    });
  }
}

export class SafariWindow implements BrowserWindow {
  readonly closedByUser: Promise<void>;
  private closing = false;

  private constructor(
    private readonly id: string,
    private readonly origin: string,
    private readonly started: boolean,
    closed: Promise<void>,
    private readonly stopWatching: () => void,
  ) {
    this.closedByUser = new Promise((resolve) => {
      void closed.then(() => {
        if (!this.closing) {
          resolve();
          void this.close();
        }
      });
    });
  }

  /** `tab` when Safari showed the page in a window that was there before; rejects when it could not be scripted. */
  static open(url: string): Promise<SafariWindow | "tab"> {
    return new Promise((resolve, reject) => {
      // AppleScript's `log` writes to stderr, and does so at once.
      const child = spawn("/usr/bin/osascript", ["-e", OPEN, url], { stdio: ["ignore", "ignore", "pipe"] });
      const output = new SafariOutput();
      let reportClosed!: () => void;
      const closed = new Promise<void>((done) => (reportClosed = done));
      let text = "";
      child.stderr.on("data", (chunk: Buffer) => {
        text = (text + chunk.toString("utf8")).slice(-1_000);
        for (const message of output.push(chunk.toString("utf8"))) {
          if (message.type === "window") {
            resolve(new SafariWindow(message.id, `${new URL(url).origin}/`, message.started, closed, () => child.kill()));
          } else if (message.type === "tab") {
            resolve("tab");
          } else {
            reportClosed();
          }
        }
      });
      child.on("error", reject);
      // Without effect once the window is open.
      child.on("close", () => reject(new Error(text.trim())));
    });
  }

  reload(): Promise<void> {
    return this.command(RELOAD, [this.id, this.origin]);
  }

  async close(): Promise<void> {
    this.closing = true;
    this.stopWatching();
    await this.command(CLOSE, [this.id, this.origin, String(this.started)]);
  }

  private command(script: string, args: string[]): Promise<void> {
    return new Promise((resolve) => {
      const child = spawn("/usr/bin/osascript", ["-e", script, ...args], { stdio: "ignore", timeout: COMMAND_TIMEOUT_MS });
      child.on("error", () => resolve());
      child.on("close", () => resolve());
    });
  }
}
