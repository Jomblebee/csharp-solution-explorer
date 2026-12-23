// The processes another process started. netcoredbg does not say which program it launched when it
// gives up on it, and leaves it behind. Kept free of `vscode` so it can be tested.

import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The running processes `parent` started itself; none when the system does not tell. */
export async function childrenOf(parent: number): Promise<number[]> {
  try {
    switch (process.platform) {
      case "win32":
        return await windowsChildren(parent);
      case "linux":
        return await linuxChildren(parent);
      default:
        return parsePs((await run("ps", ["-A", "-o", "pid=,ppid=,stat="])).stdout, parent);
    }
  } catch {
    return [];
  }
}

/** Lines of `pid ppid state`; a `Z` has ended and only waits for its parent to notice. */
export function parsePs(text: string, parent: number): number[] {
  return text
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([, ppid, state]) => Number(ppid) === parent && !state?.startsWith("Z"))
    .map(([pid]) => Number(pid));
}

/** From /proc, since small container images have no `ps`. */
async function linuxChildren(parent: number): Promise<number[]> {
  const lines = await Promise.all(
    (await readdir("/proc"))
      .filter((name) => /^\d+$/.test(name))
      .map(async (pid) => {
        const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
        // `pid (name) state ppid …`; the name may contain spaces and brackets.
        const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        return `${pid} ${ppid} ${state}`;
      }),
  );
  return parsePs(lines.join("\n"), parent);
}

async function windowsChildren(parent: number): Promise<number[]> {
  // conhost.exe is the console window Windows itself adds.
  const query = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${parent} AND Name<>'conhost.exe'" | ForEach-Object { $_.ProcessId }`;
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", query], { windowsHide: true, timeout: 20_000 });
  return stdout.split(/\s+/).filter(Boolean).map(Number);
}
