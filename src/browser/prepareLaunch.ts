import * as vscode from "vscode";
import { readSelection } from "./browserSettings.js";
import { createBrowserPlan, type BrowserPlan, type WebAssemblyKind } from "./window/browserPlan.js";
import { findTakenAddress } from "./window/readiness.js";
import type { ResolvedLaunchProfile } from "../solutionExplorer/parsers/launchSettingsReader.js";

/**
 * Decides, before the program starts, which browser window goes with it. When another program already
 * holds the address, F5 would show that one; so the user is asked. `cancelled`: do not start.
 */
export async function prepareBrowserLaunch(input: {
  project: string;
  profile: ResolvedLaunchProfile | undefined;
  env: Record<string, string>;
  webAssembly?: WebAssemblyKind;
  /** A run of the same project is still there; VS Code resolves a changed launch.json before it ends one for a restart. */
  running: boolean;
}): Promise<BrowserPlan | undefined | "cancelled"> {
  // A restart keeps the window it has, whatever was chosen in the meantime.
  if (!input.running && readSelection().browser.family === "none") {
    return undefined;
  }
  const plan = createBrowserPlan({ ...input, inheritedEnv: process.env });
  if (!plan) {
    return undefined;
  }
  const ask = !input.running && !plan.guessed;
  const taken = await findTakenAddress(plan.addresses, ask ? undefined : 0);
  if (!taken) {
    return plan;
  }
  if (!ask) {
    // Port 5000, the guess, is AirPlay's on macOS; nobody chose it, so there is nothing to ask.
    return { ...plan, occupied: true };
  }
  const START = "Start Anyway";
  const choice = await vscode.window.showWarningMessage(
    `${taken.url} is already in use by another program, perhaps by an earlier run. ` +
      "End that program, or change the address in the launch profile.",
    START,
  );
  return choice === START ? { ...plan, occupied: true } : "cancelled";
}
