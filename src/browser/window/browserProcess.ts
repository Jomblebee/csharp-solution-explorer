import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { detachedSpawnOptions, killTree } from "../../shared/killProcess.js";
import { wait } from "./browserWindow.js";
import type { CdpTransport } from "./cdpHub.js";

/** How long a browser gets to save its profile and end before it is killed. */
const END_TIMEOUT_MS = 5_000;

export class BrowserProcess {
  readonly startedAt = Date.now();
  /** Resolves when the process ended, or never started; then with the reason. */
  readonly exited: Promise<Error | undefined>;
  private ended = false;

  private constructor(readonly child: ChildProcess) {
    this.exited = new Promise((resolve) => {
      child.once("error", (error) => {
        this.ended = true;
        resolve(error);
      });
      child.once("exit", () => {
        this.ended = true;
        resolve(undefined);
      });
    });
  }

  static start(executable: string, args: string[], stdio: StdioOptions = "ignore"): BrowserProcess {
    const env = { ...process.env };
    // VS Code's own; they break a browser started from it.
    for (const name of ["ELECTRON_RUN_AS_NODE", "GDK_PIXBUF_MODULEDIR", "GDK_PIXBUF_MODULE_FILE"]) {
      delete env[name];
    }
    return new BrowserProcess(spawn(executable, args, { stdio, env, ...detachedSpawnOptions }));
  }

  /** `ask` requests the end; whatever still runs after a while is killed. */
  async end(ask: () => void): Promise<void> {
    if (this.ended) {
      return;
    }
    ask();
    await Promise.race([this.exited, wait(END_TIMEOUT_MS)]);
    if (!this.ended) {
      killTree(this.child);
      await Promise.race([this.exited, wait(END_TIMEOUT_MS)]);
    }
  }
}

/**
 * The way a user would close a program: Windows sends its windows a close message, elsewhere it is
 * SIGTERM. On Windows firefox.exe is a launcher, so the message goes to the processes below it too.
 */
export function askToEnd(child: ChildProcess): void {
  if (child.pid === undefined) {
    return;
  }
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/t"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
  } else {
    child.kill("SIGTERM");
  }
}

/** The DevTools protocol over file descriptors 3 and 4 (`--remote-debugging-pipe`), which no other program can reach. */
export class PipeTransport implements CdpTransport {
  onMessage: (text: string) => void = () => {};
  onClose: () => void = () => {};
  private readonly toBrowser: NodeJS.WritableStream;
  private parts: Buffer[] = [];

  constructor(child: ChildProcess) {
    this.toBrowser = child.stdio[3] as NodeJS.WritableStream;
    const fromBrowser = child.stdio[4] as NodeJS.ReadableStream;
    this.toBrowser.on("error", () => {});
    fromBrowser.on("error", () => {});
    fromBrowser.on("data", (chunk: Buffer) => this.receive(chunk));
    child.once("exit", () => this.onClose());
    child.once("error", () => this.onClose());
  }

  send(text: string): void {
    this.toBrowser.write(`${text}\0`);
  }

  private receive(chunk: Buffer): void {
    let start = 0;
    for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
      this.parts.push(chunk.subarray(start, end));
      const text = Buffer.concat(this.parts).toString("utf8");
      this.parts = [];
      start = end + 1;
      this.onMessage(text);
    }
    if (start < chunk.length) {
      this.parts.push(chunk.subarray(start));
    }
  }
}
