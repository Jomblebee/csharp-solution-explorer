// Starts a Chromium browser and waits for its window, more than once when needed. Kept free of
// `vscode` so it can be tested.

import type { StdioOptions } from "node:child_process";
import { BrowserProcess, PipeTransport } from "./browserProcess.js";
import { wait, WindowLostError } from "./browserWindow.js";
import { ChromiumWindow } from "./chromiumWindow.js";
import type { ClaimedProfile } from "./profiles.js";

const MAX_TRIES = 3;
const PIPES: StdioOptions = ["ignore", "ignore", "ignore", "pipe", "pipe"];

export interface ChromiumStart {
  /** A profile that is not in `skip`. */
  claim(skip: ReadonlySet<string>): ClaimedProfile;
  start(profile: ClaimedProfile, stdio: StdioOptions): BrowserProcess;
  log(line: string): void;
  /** Before the last try. */
  pauseMs?: number;
}

/**
 * The second try takes the next profile: a browser we do not know of may hold the first one, and then
 * the new process only hands over to it and ends. When that one ends by itself too, the browser gets
 * a moment and a last try, with the first profile again, which has the logins. One that runs without
 * showing a window has used up its time already.
 */
export async function startChromium({ claim, start, log, pauseMs = 3_000 }: ChromiumStart): Promise<ChromiumWindow> {
  const tried = new Set<string>();
  for (let number = 1; ; number++) {
    const profile = claim(number === MAX_TRIES ? new Set() : tried);
    const started = start(profile, PIPES);
    const window = new ChromiumWindow(new PipeTransport(started.child), (ask) => started.end(ask));
    try {
      await window.ready();
      return window;
    } catch (err) {
      const { exitCode, signalCode } = started.child;
      const endedItself = exitCode !== null || signalCode !== null;
      await window.close();
      const failure = await Promise.race([started.exited, Promise.resolve(undefined)]);
      tried.add(profile.dir);
      log(
        endedItself
          ? `The browser ended ${Date.now() - started.startedAt} ms after its start, before it had a window (code ${exitCode ?? "none"}, signal ${signalCode ?? "none"}).`
          : `The browser did not open a window (${failure?.message ?? "no answer"}).`,
      );
      if (failure || !(err instanceof WindowLostError) || number >= (endedItself ? MAX_TRIES : 2)) {
        throw failure ?? err;
      }
      if (number === MAX_TRIES - 1) {
        await wait(pauseMs);
      }
    }
  }
}
