// Our own browser profiles: one folder per browser and workspace, kept between runs so logins stay.
// No `vscode` import, so the locking is unit-testable.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import type { Browser } from "../types.js";

export interface ClaimedProfile {
  dir: string;
  /** Names the process that uses the profile, so another VS Code window does not take it. */
  usedBy(pid: number | undefined): void;
  release(): void;
}

/** The profile's folder name: decides which runs share logins. */
export function profileName(browser: Browser, workspace: string): string {
  const id = browser.id.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  // The hash of a custom browser's name keeps "a b" and "a-b" apart.
  const hash = createHash("sha256").update(`${browser.id}\n${workspace}`).digest("hex").slice(0, 10);
  return `${id}-${hash}`;
}

/** Snap packages may not write to hidden folders such as ~/.config; their own common folder they may. */
export function profileRoot(storage: string, browser: Browser, homeDir: string): string {
  const snap = /^\/snap\/bin\/([^/]+)$/.exec(browser.executable ?? "");
  return snap ? path.posix.join(homeDir, "snap", snap[1], "common", "csharp-solution-explorer") : path.join(storage, "browser-profiles");
}

const claimed = new Set<string>();

/** The profile `name`, or a numbered sibling while a running browser uses it. */
export function claimProfile(root: string, name: string, skip?: ReadonlySet<string>): ClaimedProfile {
  for (let number = 1; ; number++) {
    const dir = path.join(root, number === 1 ? name : `${name}-${number}`);
    const lock = `${dir}.lock`;
    if (claimed.has(dir) || skip?.has(dir) || isUsedBy(readPid(lock), dir)) {
      continue;
    }
    mkdirSync(dir, { recursive: true });
    claimed.add(dir);
    writeFileSync(lock, String(process.pid));
    return {
      dir,
      usedBy: (pid) => {
        if (pid !== undefined) {
          writeFileSync(lock, String(pid));
        }
      },
      release: () => {
        claimed.delete(dir);
        rmSync(lock, { force: true });
      },
    };
  }
}

function readPid(lock: string): number | undefined {
  try {
    const pid = Number(readFileSync(lock, "utf8"));
    return Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
}

/** The number of a browser that is gone may belong to any program by now; ours has the folder in its command line. */
function isUsedBy(pid: number | undefined, dir: string): boolean {
  return pid !== undefined && isAlive(pid) && (commandLine(pid)?.includes(dir) ?? true);
}

/** Undefined when the system does not tell. */
function commandLine(pid: number): string | undefined {
  const run = (command: string, args: string[]): string =>
    execFileSync(command, args, { encoding: "utf8", timeout: 5_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  try {
    if (process.platform === "linux") {
      return readFileSync(`/proc/${pid}/cmdline`, "utf8");
    }
    return process.platform === "win32"
      ? run("powershell.exe", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`]) || undefined
      : run("/bin/ps", ["-ww", "-o", "command=", "-p", String(pid)]);
  } catch {
    return undefined;
  }
}

function isAlive(pid: number): boolean {
  if (pid === process.pid) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
