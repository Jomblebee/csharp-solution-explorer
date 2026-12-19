import * as vscode from "vscode";
import { getStartupProjectFsPath } from "../launchProfiles/launchProfileState.js";
import {
  getBuildConfiguration,
  onDidChangeBuildConfiguration,
  setBuildConfiguration,
} from "./buildConfigurationState.js";
import { mergeBuildConfigurations, parseDeclaredConfigurations } from "./buildConfigurations.js";

/** Configurations the startup project declares via `<Configurations>` ([] when none or unreadable). */
export async function readDeclaredConfigurations(): Promise<string[]> {
  const startup = getStartupProjectFsPath();
  if (!startup) {
    return [];
  }
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(startup));
    return parseDeclaredConfigurations(new TextDecoder().decode(bytes));
  } catch {
    return [];
  }
}

/** Visual Studio's configuration dropdown as a QuickPick: Debug, Release and declared ones. */
export async function selectBuildConfigurationCommand(): Promise<void> {
  const current = getBuildConfiguration();
  const items = mergeBuildConfigurations(await readDeclaredConfigurations()).map((name) => ({
    label: name,
    description: name === current ? "current" : undefined,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    title: "Select Build Configuration",
    placeHolder: `Used by Build, Rebuild, Run, Test, Clean and debugging (current: ${current})`,
  });
  if (picked) {
    setBuildConfiguration(picked.label);
  }
}

/**
 * The status-bar half of Visual Studio's toolbar dropdown: shows the active configuration left of
 * the startup project and opens the picker on click.
 */
export class BuildConfigurationStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly subscriptions: vscode.Disposable[];

  constructor(command: string) {
    // Priority 4 sits left of the startup project (3) and launch profile (2) items, as in VS.
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 4);
    this.item.command = command;
    this.subscriptions = [onDidChangeBuildConfiguration(() => this.render())];
    this.render();
    this.item.show();
  }

  private render(): void {
    const configuration = getBuildConfiguration();
    this.item.text = `$(gear) ${configuration}`;
    this.item.tooltip = `Build configuration: ${configuration}\nClick to change it`;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.item.dispose();
  }
}
