// The vscode-side half of the fast up-to-date check (see buildFreshness.ts): the session-wide build
// stamps, the setting, and the one place that turns a verdict into "skip" plus a visible note.
// Both debug entry points — F5 through the configuration provider and the terminal flow — use it,
// so they agree on when a build was recorded and when it may be skipped.

import { existsSync } from "node:fs";
import * as vscode from "vscode";
import { BuildStamps, checkBuildFreshness, snapshotInputs } from "./buildFreshness.js";
import { CONFIG_SECTION } from "./debugSettings.js";

/** When each (project, configuration, framework) last built successfully from a debug start. */
const stamps = new BuildStamps();

function enabled(): boolean {
  return vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>("skipBuildWhenUpToDate", true);
}

/**
 * True when the build before this debug start can be skipped. Writes one line to `log` either way,
 * so the "C# Debugger" output always says whether — and why — a build ran.
 */
export async function canSkipBuild(
  projectFsPath: string,
  configuration: string,
  framework: string | undefined,
  log: (line: string) => void,
): Promise<boolean> {
  if (!enabled()) {
    return false;
  }
  const started = Date.now();
  const verdict = await checkBuildFreshness(projectFsPath, stamps.get(projectFsPath, configuration, framework));
  const elapsed = Date.now() - started;
  if (verdict.kind === "stale") {
    log(`Building because ${verdict.reason}.`);
    return false;
  }
  log(
    `Build skipped: nothing changed in ${verdict.projects} project(s) since the last build ` +
      `(${verdict.entriesChecked} files checked in ${elapsed} ms).`,
  );
  vscode.window.setStatusBarMessage("$(check) C#: build skipped — no changes since the last build", 5000);
  return true;
}

/**
 * Runs `build` and, when it succeeds, records the moment it *started* — a file saved while the build
 * was running is then newer than the stamp, so the next check builds again.
 */
export async function recordingBuild(
  projectFsPath: string,
  configuration: string,
  framework: string | undefined,
  build: () => Promise<boolean>,
): Promise<boolean> {
  const started = Date.now();
  const ok = await build();
  if (ok && enabled()) {
    stamps.record(projectFsPath, configuration, framework, await snapshotInputs(projectFsPath, started));
  }
  return ok;
}

/**
 * A skipped build trusts that the output is still there. `dotnet clean`, a deleted `bin` or a build
 * of the same project from elsewhere can break that without touching any input, so the resolved
 * program is checked before launching it.
 */
export function outputMissing(program: string): boolean {
  return !existsSync(program);
}
