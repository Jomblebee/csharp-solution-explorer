import * as vscode from "vscode";
import { isWebSdk, parseSdkAttribute } from "../solutionExplorer/parsers/csprojReader.js";
import {
  getStartupProjectFsPath,
  onDidChangeLaunchProfileState,
} from "../solutionExplorer/launchProfiles/launchProfileState.js";
import { selectBrowser } from "./browserPicker.js";
import {
  isPrivateWindow,
  onDidChangeBrowserSettings,
  readSelection,
  SELECT_BROWSER_COMMAND_ID,
} from "./browserSettings.js";

/** Registers "Select Browser for F5" and its status bar item, shown for a web startup project. */
export function registerBrowserSelection(context: vscode.ExtensionContext): void {
  // Right after the launch profile item (priority 2).
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1.9);
  item.name = "Browser for F5";
  item.command = SELECT_BROWSER_COMMAND_ID;
  let renderToken = 0;

  const render = async (): Promise<void> => {
    const token = ++renderToken;
    const web = await isWebProject(getStartupProjectFsPath());
    if (token !== renderToken) {
      return;
    }
    if (!web) {
      item.hide();
      return;
    }
    const { browser, missingId } = readSelection();
    const none = browser.family === "none";
    const icon = missingId ? "$(warning)" : none ? "$(circle-slash)" : "$(globe)";
    item.text = `${icon} ${browser.name}${isPrivateWindow() && !none ? " (private)" : ""}`;
    item.tooltip = missingId
      ? "The chosen browser was not found. Click to choose another one."
      : none
        ? "F5 opens no browser. Click to choose one."
        : "Browser F5 opens. Click to change it.";
    item.show();
  };

  context.subscriptions.push(
    item,
    vscode.commands.registerCommand(SELECT_BROWSER_COMMAND_ID, async () => {
      await selectBrowser();
      // A browser may have been installed since the last look.
      await render();
    }),
    onDidChangeLaunchProfileState(() => void render()),
    onDidChangeBrowserSettings(() => void render()),
  );
  void render();
}

async function isWebProject(projectFsPath: string | undefined): Promise<boolean> {
  if (!projectFsPath) {
    return false;
  }
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(projectFsPath));
    return isWebSdk(parseSdkAttribute(new TextDecoder().decode(bytes)));
  } catch {
    return false;
  }
}
