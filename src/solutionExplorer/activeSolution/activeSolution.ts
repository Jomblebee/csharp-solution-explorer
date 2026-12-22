// Wires `ActiveSolutionState` into VS Code: the workspace state it remembers the choice in, discovery,
// the `csharpSolutionExplorer.solution` setting, the context keys behind the start page, and the
// Switch Solution… command. Every feature that works on "the solution" asks `getActiveSolution()`.

import { existsSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { affectsDiscovery, findWorkspaceSolutions, watchSolutionDiscovery } from "../solutionDiscovery.js";
import { ActiveSolutionState } from "./activeSolutionState.js";
import type { FolderRef } from "./activeSolutionRules.js";

export const SWITCH_SOLUTION_COMMAND_ID = "csharpSolutionExplorer.switchSolution";
/** True while several solutions exist and none is chosen: the start page shows instead of the tree. */
const CHOICE_PENDING_CONTEXT = "csharpSolutionExplorer.solutionChoicePending";
/** True while a solution is active. */
const HAS_SOLUTION_CONTEXT = "csharpSolutionExplorer.hasActiveSolution";
const SOLUTION_SETTING = "csharpSolutionExplorer.solution";
/** Read when `solution` is unset, so a workspace that set it for the language server keeps working. */
const LEGACY_SOLUTION_SETTING = "csharpSolutionExplorer.languageServer.solutionPath";
const REFRESH_DEBOUNCE_MS = 300;

let state: ActiveSolutionState | undefined;

/**
 * The active solution of this window. Before activation (unit tests of modules that import this) it is
 * a state that never finds a solution, so callers need no undefined check.
 */
export function getActiveSolution(): ActiveSolutionState {
  state ??= createState(undefined);
  return state;
}

/** Creates the state, its triggers and Switch Solution…; must run before the tree provider exists. */
export function initActiveSolution(context: vscode.ExtensionContext): ActiveSolutionState {
  state = createState(context.workspaceState);
  const active = state;
  // Before the watcher below: a solution appearing must be searched anew when the refresh asks.
  context.subscriptions.push(watchSolutionDiscovery());

  let timer: NodeJS.Timeout | undefined;
  const scheduleRefresh = (): void => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => void active.refresh(), REFRESH_DEBOUNCE_MS);
  };
  // A solution appearing or disappearing can change the answer even while the tree is hidden.
  const watcher = vscode.workspace.createFileSystemWatcher("**/*.{sln,slnx}", true, true, false);
  watcher.onDidCreate(scheduleRefresh);
  watcher.onDidDelete(scheduleRefresh);

  const stopListening = active.onDidChange(() => setContextKeys(active));
  setContextKeys(active);

  context.subscriptions.push(
    watcher,
    { dispose: stopListening },
    { dispose: () => timer && clearTimeout(timer) },
    vscode.workspace.onDidChangeWorkspaceFolders(scheduleRefresh),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        affectsDiscovery(event) ||
        event.affectsConfiguration(SOLUTION_SETTING) ||
        event.affectsConfiguration(LEGACY_SOLUTION_SETTING)
      ) {
        scheduleRefresh();
      }
    }),
    // A solution file path as argument switches without asking (keybindings, tests); from the
    // palette, the title bar or a tree node it asks.
    vscode.commands.registerCommand(SWITCH_SOLUTION_COMMAND_ID, async (target?: unknown) => {
      const file = typeof target === "string" && /\.slnx?$/i.test(target) ? target : await pickSolution(active);
      if (file) {
        await active.switchTo(file);
      }
    }),
  );
  void active.refresh();
  return active;
}

/**
 * The active solution, asking the user first when several exist and none is chosen yet (Build
 * Solution, the NuGet manager). Undefined when there is no solution or the user cancels.
 */
export async function ensureActiveSolution(): Promise<string | undefined> {
  const active = getActiveSolution();
  const resolution = await active.refresh();
  if (resolution.kind === "active") {
    return resolution.solution;
  }
  if (resolution.kind === "none") {
    return undefined;
  }
  const file = await pickSolution(active);
  if (file) {
    await active.switchTo(file);
  }
  return file;
}

function createState(store: vscode.Memento | undefined): ActiveSolutionState {
  const memory = new Map<string, unknown>();
  return new ActiveSolutionState({
    store: store ?? {
      get: (key) => memory.get(key),
      update: async (key, value) => {
        memory.set(key, value);
      },
    },
    folders: workspaceFolders,
    discover: discoverSolutions,
    configured: () => {
      const config = vscode.workspace.getConfiguration();
      const value = config.get<string>(SOLUTION_SETTING, "");
      return value.trim() ? value : config.get<string>(LEGACY_SOLUTION_SETTING, "");
    },
    exists: existsSync,
  });
}

function workspaceFolders(): FolderRef[] {
  return (vscode.workspace.workspaceFolders ?? [])
    .filter((folder) => folder.uri.scheme === "file")
    .map((folder) => ({ name: folder.name, fsPath: folder.uri.fsPath }));
}

/** Every solution discovery finds, shallowest first, then by path (as the language server always did). */
async function discoverSolutions(): Promise<string[]> {
  const uris = await findWorkspaceSolutions();
  const depth = (p: string): number => p.split(/[\\/]/).length;
  return uris.map((uri) => uri.fsPath).sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
}

function setContextKeys(active: ActiveSolutionState): void {
  void vscode.commands.executeCommand("setContext", CHOICE_PENDING_CONTEXT, active.choicePending);
  void vscode.commands.executeCommand("setContext", HAS_SOLUTION_CONTEXT, active.activeSolution !== undefined);
}

interface SolutionPick extends vscode.QuickPickItem {
  file?: string;
  browse?: true;
}

/** The quick pick behind Open Solution… and Switch Solution…; undefined when cancelled. */
async function pickSolution(active: ActiveSolutionState): Promise<string | undefined> {
  const candidates = await active.candidates();
  const current = active.activeSolution;
  const items: SolutionPick[] = candidates.map((file) => ({
    label: path.basename(file),
    description: [relativeDir(file), file === current ? "active" : ""].filter(Boolean).join(" · "),
    file,
  }));
  if (items.length > 0) {
    items.push({ label: "", kind: vscode.QuickPickItemKind.Separator });
  }
  items.push({ label: "$(folder-opened) Browse…", description: "any .sln or .slnx file", browse: true });

  const picked = await vscode.window.showQuickPick(items, {
    title: current ? "Switch Solution" : "Open Solution",
    placeHolder: "The solution the Solution Explorer, the language server, builds and tests work on",
  });
  if (!picked) {
    return undefined;
  }
  if (picked.file) {
    return picked.file;
  }
  const chosen = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: "Open Solution",
    filters: { Solutions: ["sln", "slnx"] },
    defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
  });
  return chosen?.[0]?.fsPath;
}

/** The solution's folder relative to its workspace folder, `""` at the root. */
function relativeDir(file: string): string {
  const folder = workspaceFolders()
    .filter((f) => !path.relative(f.fsPath, file).startsWith(".."))
    .sort((a, b) => b.fsPath.length - a.fsPath.length)[0];
  if (!folder) {
    return path.dirname(file);
  }
  return path.relative(folder.fsPath, path.dirname(file)).split(path.sep).join("/");
}
