import { readdirSync, readFileSync, statSync } from "node:fs";
import * as os from "node:os";
import * as vscode from "vscode";
import { isRemoteWindow } from "../shared/remoteWindow.js";
import {
  DEFAULT_BROWSER,
  findBrowsers,
  NO_BROWSER,
  preferredBrowser,
  remoteBrowsers,
  type BrowserEnv,
  type CustomBrowserEntry,
} from "./catalog.js";
import type { Browser } from "./types.js";

export const SELECT_BROWSER_COMMAND_ID = "csharpSolutionExplorer.selectBrowser";

const SECTION = "csharpSolutionExplorer.browser";

/** Fires when any `csharpSolutionExplorer.browser.*` setting changes. */
export const onDidChangeBrowserSettings: vscode.Event<void> = (listener, thisArgs, disposables) =>
  vscode.workspace.onDidChangeConfiguration(
    (event) => {
      if (event.affectsConfiguration(SECTION)) {
        listener.call(thisArgs);
      }
    },
    undefined,
    disposables,
  );

function config(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(SECTION);
}

/** The browser F5 starts. A chosen one that is gone is reported, and the default browser is used. */
export function getSelectedBrowser(): Promise<Browser> {
  const { browser, missingId } = readSelection();
  if (missingId !== undefined) {
    void reportMissing(missingId);
  }
  return Promise.resolve(browser);
}

export function isPrivateWindow(): boolean {
  return config().get<boolean>("privateWindow", false);
}

export function closeEndsDebugging(): boolean {
  return config().get<boolean>("closeEndsDebugging", true);
}

export function useOwnWindow(): boolean {
  return config().get<boolean>("ownWindow", true);
}

/** As `getSelectedBrowser`, but without a message: for UI that only shows the choice. */
export function readSelection(): { browser: Browser; missingId?: string } {
  const browsers = listBrowsers();
  const chosen = config().get<string>("default", "").trim();
  if (!chosen) {
    return { browser: preferredBrowser(browsers) };
  }
  const browser = browsers.find((candidate) => candidate.id === chosen);
  return browser ? { browser } : { browser: DEFAULT_BROWSER, missingId: chosen };
}

/** What can be chosen in this window; "No browser" comes first. */
export function listBrowsers(): Browser[] {
  const found = isRemoteWindow() ? remoteBrowsers(customEntries()) : findBrowsers(hostEnv(), customEntries());
  return [NO_BROWSER, ...found];
}

export function customEntries(): CustomBrowserEntry[] {
  const raw = config().get<unknown>("custom", []);
  return Array.isArray(raw) ? raw.filter(isCustomEntry) : [];
}

export async function setSelectedBrowser(id: string): Promise<void> {
  await update("default", id);
}

export async function setPrivateWindow(value: boolean): Promise<void> {
  await update("privateWindow", value);
}

export async function setCustomEntries(entries: CustomBrowserEntry[]): Promise<void> {
  // Machine scope: a repository must not be able to name a program that F5 starts.
  await config().update("custom", entries, vscode.ConfigurationTarget.Global);
}

/** Writes where the value comes from, so a workspace override does not swallow the choice. */
async function update(key: string, value: unknown): Promise<void> {
  const inspected = config().inspect(key);
  const target =
    inspected?.workspaceValue === undefined
      ? vscode.ConfigurationTarget.Global
      : vscode.ConfigurationTarget.Workspace;
  await config().update(key, value, target);
}

function isCustomEntry(value: unknown): value is CustomBrowserEntry {
  const entry = value as Partial<CustomBrowserEntry> | null;
  return typeof entry?.name === "string" && entry.name !== "" && typeof entry.path === "string" && entry.path !== "";
}

async function reportMissing(id: string): Promise<void> {
  const select = "Select Browser";
  const name = id.replace(/^custom:/, "");
  const picked = await vscode.window.showWarningMessage(
    `The browser "${name}" chosen for F5 was not found. The default browser is used instead.`,
    select,
  );
  if (picked === select) {
    await vscode.commands.executeCommand(SELECT_BROWSER_COMMAND_ID);
  }
}

export function hostEnv(): BrowserEnv {
  const stat = (file: string): ReturnType<typeof statSync> | undefined => {
    try {
      return statSync(file);
    } catch {
      return undefined;
    }
  };
  return {
    platform: process.platform,
    env: process.env,
    homeDir: os.homedir(),
    isFile: (file) => stat(file)?.isFile() ?? false,
    isDirectory: (file) => stat(file)?.isDirectory() ?? false,
    listDirectory: (directory) => {
      try {
        return readdirSync(directory);
      } catch {
        return [];
      }
    },
    readText: (file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return undefined;
      }
    },
  };
}
