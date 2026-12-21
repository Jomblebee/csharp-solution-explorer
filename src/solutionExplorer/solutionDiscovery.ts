import * as vscode from "vscode";
import { buildDiscoveryExcludeGlob } from "./discoveryExclude.js";
import { filterGitIgnored } from "./gitIgnoreFilter.js";
import { timedAsync } from "../shared/perfStats.js";

export const DISCOVERY_EXCLUDE_SETTING = "csharpSolutionExplorer.solutionDiscovery.exclude";
export const RESPECT_GITIGNORE_SETTING = "csharpSolutionExplorer.solutionDiscovery.respectGitIgnore";

/**
 * The exclude pattern for scanning `folder`: built-in defaults, the extension's own exclude setting
 * and the enabled `files.exclude` entries, all read with the folder's scope so per-folder settings in
 * a multi-root workspace apply.
 */
export function discoveryExclude(folder: vscode.WorkspaceFolder): vscode.RelativePattern {
  const userExcludes = vscode.workspace
    .getConfiguration("csharpSolutionExplorer", folder.uri)
    .get<unknown>("solutionDiscovery.exclude", []);
  const filesExclude = vscode.workspace.getConfiguration("files", folder.uri).get<unknown>("exclude", {});
  return new vscode.RelativePattern(folder, buildDiscoveryExcludeGlob(userExcludes, filesExclude));
}

/** Finds files matching any of `globs` in every workspace folder, honouring `discoveryExclude`. */
export async function findWorkspaceFiles(globs: readonly string[]): Promise<vscode.Uri[]> {
  const found: vscode.Uri[] = [];
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    found.push(...(await findFilesInFolder(folder, globs)));
  }
  return found;
}

/**
 * Finds files matching any of `globs` inside `folder`, honouring `discoveryExclude` and, unless
 * `solutionDiscovery.respectGitIgnore` is off, leaving out what git ignores there.
 */
export function findFilesInFolder(folder: vscode.WorkspaceFolder, globs: readonly string[]): Promise<vscode.Uri[]> {
  return timedAsync(`Workspace search for ${globs.join(", ")}`, () => findFilesInFolderNow(folder, globs));
}

async function findFilesInFolderNow(folder: vscode.WorkspaceFolder, globs: readonly string[]): Promise<vscode.Uri[]> {
  const exclude = discoveryExclude(folder);
  const found: vscode.Uri[] = [];
  for (const glob of globs) {
    found.push(...(await vscode.workspace.findFiles(new vscode.RelativePattern(folder, glob), exclude)));
  }
  const respectGitIgnore = vscode.workspace
    .getConfiguration("csharpSolutionExplorer", folder.uri)
    .get<boolean>("solutionDiscovery.respectGitIgnore", true);
  if (!respectGitIgnore || found.length === 0 || folder.uri.scheme !== "file") {
    return found;
  }
  const kept = new Set(await filterGitIgnored(folder.uri.fsPath, found.map((uri) => uri.fsPath)));
  return found.filter((uri) => kept.has(uri.fsPath));
}

/** The `.sln`/`.slnx` files in `folder`, sorted by path. */
export async function findSolutionsInFolder(folder: vscode.WorkspaceFolder): Promise<vscode.Uri[]> {
  return (await findFilesInFolder(folder, ["**/*.sln", "**/*.slnx"])).sort((a, b) =>
    a.fsPath.localeCompare(b.fsPath),
  );
}

/** Whether a configuration change alters which files discovery finds. */
export function affectsDiscovery(event: vscode.ConfigurationChangeEvent): boolean {
  return (
    event.affectsConfiguration(DISCOVERY_EXCLUDE_SETTING) ||
    event.affectsConfiguration(RESPECT_GITIGNORE_SETTING) ||
    event.affectsConfiguration("files.exclude")
  );
}
