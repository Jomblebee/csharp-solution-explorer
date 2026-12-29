// `writeFileSync` and `rmSync` for tests that share their files with other programs. On Windows a
// file the language server, a build or a virus scanner has just opened cannot be written or removed
// for a moment. `rmSync` has retries of its own, but only for folders. A folder another program (git,
// for one) still writes into while it is being removed turns out not to be empty.

import * as fs from "node:fs";

const LOCKED = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);

/** Runs `action` again while it fails because of a lock, for up to `timeoutMs`. */
export function retryWhileLocked(action: () => void, timeoutMs = 10_000): void {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      action();
      return;
    } catch (error) {
      if (!LOCKED.has((error as NodeJS.ErrnoException).code ?? "") || Date.now() > deadline) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

export const writeFileSync = (file: string, data: string, options?: fs.WriteFileOptions): void =>
  retryWhileLocked(() => fs.writeFileSync(file, data, options));

export const rmSync = (file: string, options?: fs.RmOptions): void => retryWhileLocked(() => fs.rmSync(file, options));
