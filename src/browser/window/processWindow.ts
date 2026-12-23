import type { BrowserWindow } from "./browserWindow.js";
import type { FirefoxEndpoint } from "../firefoxDebugging/firefoxSession.js";
import { askToEnd, type BrowserProcess } from "./browserProcess.js";
import { watchMacWindows } from "./macWindowWatch.js";

/** A program that ends this soon has handed the address over to a running one; its window is not ours. */
const HANDOVER_MS = 3_000;

/** A browser we can only start and end: Firefox and Ladybird, always with a profile of ours. */
export class ProcessWindow implements BrowserWindow {
  readonly closedByUser: Promise<void>;
  private closing = false;
  private stopWatching: (() => void) | undefined;

  /** `pageProcess`: see macWindowWatch.ts. */
  constructor(
    private readonly process: BrowserProcess,
    pageProcess?: string,
    /** Where a debugger can connect, when the window was opened for that. */
    readonly debugging?: FirefoxEndpoint,
  ) {
    this.closedByUser = new Promise((resolve) => {
      const closed = (): void => {
        if (!this.closing) {
          resolve();
          // On macOS the browser would stay in the Dock without a window.
          void this.close();
        }
      };
      void process.exited.then(() => {
        this.stopWatching?.();
        if (Date.now() - process.startedAt >= HANDOVER_MS) {
          closed();
        }
      });
      const { pid } = process.child;
      if (globalThis.process.platform === "darwin" && pid !== undefined) {
        this.stopWatching = watchMacWindows(pid, pageProcess, closed);
      }
    });
  }

  reload(): Promise<void> {
    return Promise.resolve();
  }

  async close(): Promise<void> {
    this.closing = true;
    this.stopWatching?.();
    await this.process.end(() => askToEnd(this.process.child));
  }
}
