import * as vscode from "vscode";
import { takeStartupProject, withStartupProject } from "./startupScope.js";

/**
 * The workspace's startup project and the launch profile picked per project — the state behind the
 * status bar item and the tree's startup decoration. Held in a module singleton (like
 * `treeClipboard.ts`) rather than on the tree provider, because `toProjectInfo` needs to read the
 * startup project synchronously while building every project node.
 */

/**
 * Persisted fsPath of the startup project from before it was kept per solution; moved to the first
 * solution that becomes active (see `takeStartupProject`).
 */
const STARTUP_KEY = "csharpSolutionExplorer.startupProject";
/** Persisted map of solution fsPath (`""` without a solution) → its startup project's fsPath. */
const STARTUP_BY_SOLUTION_KEY = "csharpSolutionExplorer.startupProjects";
/** Persisted map of project fsPath → chosen launch profile name. */
const PROFILES_KEY = "csharpSolutionExplorer.launchProfiles";
/** Persisted list of favorite startup-project fsPaths (the Run & Search bar's quick switch). */
const FAVORITES_KEY = "csharpSolutionExplorer.startupFavorites";
/** Context key so "Clear Startup Project" only shows once one is set. */
const CONTEXT_KEY = "csharpSolutionExplorer.hasStartupProject";

/**
 * Marks "run this project with no profile at all" (`dotnet run --no-launch-profile`), which is a
 * different choice from having picked nothing yet (then the CLI applies the file's default).
 */
export const NO_PROFILE = " none";

let workspaceState: vscode.Memento | undefined;
let startupProjectFsPath: string | undefined;
let startupBySolution: Record<string, string> = {};
/** The solution whose startup project is current (`""`: none); undefined until the first scope. */
let scope: string | undefined;
let profileNames: Record<string, string> = {};
let favorites: string[] = [];

const emitter = new vscode.EventEmitter<void>();
// Separate from `emitter`: a favorite changes nothing the tree draws, so it must not refresh the tree.
const favoritesEmitter = new vscode.EventEmitter<void>();

/** Fires whenever the favorite startup projects change. */
export const onDidChangeStartupFavorites = favoritesEmitter.event;

/** Fires whenever the startup project or a project's launch profile changes. */
export const onDidChangeLaunchProfileState = emitter.event;

/**
 * Hydrates the persisted state. Must run before the tree provider is constructed, otherwise the
 * first render draws the startup project undecorated.
 */
export function initLaunchProfileState(context: vscode.ExtensionContext): void {
  workspaceState = context.workspaceState;
  startupBySolution = context.workspaceState.get<Record<string, string>>(STARTUP_BY_SOLUTION_KEY) ?? {};
  // Until the active solution is known, the pre-per-solution value keeps the first render decorated.
  startupProjectFsPath = context.workspaceState.get<string>(STARTUP_KEY);
  profileNames = context.workspaceState.get<Record<string, string>>(PROFILES_KEY) ?? {};
  favorites = context.workspaceState.get<string[]>(FAVORITES_KEY) ?? [];
  // Mirror the context key immediately so menus are correct on the first render after a reload.
  void vscode.commands.executeCommand("setContext", CONTEXT_KEY, startupProjectFsPath !== undefined);
}

/**
 * The startup project's fsPath, or undefined when none is set. Deliberately cheap and synchronous
 * (no `stat`): it is called once per project on every tree render, so a stale path simply decorates
 * nothing.
 */
export function getStartupProjectFsPath(): string | undefined {
  return startupProjectFsPath;
}

export function setStartupProject(projectFsPath: string | undefined): void {
  startupProjectFsPath = projectFsPath;
  startupBySolution = withStartupProject(startupBySolution, scope ?? "", projectFsPath);
  void workspaceState?.update(STARTUP_BY_SOLUTION_KEY, startupBySolution);
  void vscode.commands.executeCommand("setContext", CONTEXT_KEY, projectFsPath !== undefined);
  emitter.fire();
}

/**
 * Makes `solution` (undefined: no solution) the scope of the startup project, as in Visual Studio,
 * where every solution has its own: switching solutions brings that solution's startup project back.
 */
export function setStartupScope(solution: string | undefined): void {
  const next = solution ?? "";
  if (next === scope) {
    return;
  }
  scope = next;
  const legacy = workspaceState?.get<string>(STARTUP_KEY);
  const taken = takeStartupProject(startupBySolution, next, legacy);
  startupBySolution = taken.map;
  if (taken.migrated) {
    void workspaceState?.update(STARTUP_BY_SOLUTION_KEY, startupBySolution);
    void workspaceState?.update(STARTUP_KEY, undefined);
  }
  if (taken.project === startupProjectFsPath) {
    return;
  }
  startupProjectFsPath = taken.project;
  void vscode.commands.executeCommand("setContext", CONTEXT_KEY, startupProjectFsPath !== undefined);
  emitter.fire();
}

/** The profile pinned for a project, or undefined when the user has not chosen one. */
export function getActiveProfileName(projectFsPath: string): string | undefined {
  return profileNames[projectFsPath];
}

/** Passing undefined forgets the choice, so the project falls back to the file's default profile. */
export function setActiveProfileName(projectFsPath: string, name: string | undefined): void {
  if (name === undefined) {
    delete profileNames[projectFsPath];
  } else {
    profileNames[projectFsPath] = name;
  }
  void workspaceState?.update(PROFILES_KEY, profileNames);
  emitter.fire();
}

/** The favorite startup projects' fsPaths, in the order they were added. */
export function getStartupFavorites(): readonly string[] {
  return favorites;
}

export function setStartupFavorites(next: readonly string[]): void {
  favorites = [...next];
  void workspaceState?.update(FAVORITES_KEY, favorites);
  favoritesEmitter.fire();
}

export function disposeLaunchProfileState(): void {
  emitter.dispose();
  favoritesEmitter.dispose();
}

