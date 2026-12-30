import * as vscode from "vscode";
import { CANCELLED, resolveOwningProjectUri, resolveRunFramework } from "../commandUtils.js";
import { runInExternalTerminal } from "../externalTerminal.js";
import { notifyTerminalFallback } from "../../debug/externalTerminal/terminalFallback.js";
import { resolveActiveProfileName } from "../launchProfiles/launchProfileCommands.js";
import { projectFromUri, promptForStartupProject, TargetProject } from "../workspaceProjects.js";
import { getStartupProjectFsPath, NO_PROFILE } from "../launchProfiles/launchProfileState.js";
import { getBuildConfiguration } from "../buildConfiguration/buildConfigurationState.js";
import { ProjectTreeItem, SolutionTreeItem } from "../tree/treeItems.js";
import { isRemoteWindow } from "../../shared/remoteWindow.js";
import { maxCpuArgs, msbuildNodeEnv } from "../../shared/msbuild.js";
import { runDotnetInTerminal } from "../buildProblems/buildTerminal.js";
import { ensureActiveSolution, getActiveSolution } from "../activeSolution/activeSolution.js";
import { runArguments, type RunOptions } from "./runArguments.js";

// Build/Rebuild/Test/Restore/Clean accept both a project (.csproj) and a solution (.sln/.slnx) path;
// both tree items carry `info.uri`. They run in the extension's own build terminal, whose output
// feeds the Problems panel (see buildProblems/buildTerminal.ts).
export function buildTarget(item: ProjectTreeItem | SolutionTreeItem): void {
  buildFile(item.info.uri);
}

function buildFile(uri: vscode.Uri): void {
  runDotnetInTerminal("C# Solution Explorer: Build", {
    args: ["build", uri.fsPath, ...configurationArgs(), ...maxCpuArgs()],
    reportProblems: true,
  });
}

/**
 * Build Solution (Ctrl+Shift+B, as in Visual Studio): builds the active solution, asking for one
 * first while several exist and none is chosen. Without a solution it falls back to VS Code's own
 * Run Build Task, which is what Ctrl+Shift+B does everywhere else.
 */
export async function buildSolution(): Promise<void> {
  if ((await getActiveSolution().refresh()).kind === "none") {
    await vscode.commands.executeCommand("workbench.action.tasks.build");
    return;
  }
  const solution = await ensureActiveSolution();
  if (solution) {
    buildFile(vscode.Uri.file(solution));
  }
}

// `--no-incremental` forces a full recompile in a single command.
export function rebuildTarget(item: ProjectTreeItem | SolutionTreeItem): void {
  runDotnetInTerminal("C# Solution Explorer: Build", {
    args: ["build", item.info.uri.fsPath, "--no-incremental", ...configurationArgs(), ...maxCpuArgs()],
    reportProblems: true,
  });
}

/** `-c <configuration>` — the configuration chosen in the status bar (Debug by default). */
function configurationArgs(): string[] {
  return ["-c", getBuildConfiguration()];
}

export function testTarget(item: ProjectTreeItem | SolutionTreeItem): void {
  runDotnetInTerminal("C# Solution Explorer: Test", {
    args: ["test", item.info.uri.fsPath, ...configurationArgs()],
    reportProblems: true,
  });
}

/**
 * Runs a project with its selected launch profile. The profile itself is applied by the `dotnet`
 * CLI (`--launch-profile`), so environment variables and URLs need no handling here.
 */
export async function runProject(item: ProjectTreeItem): Promise<void> {
  const command = await buildRunCommand(item.info.uri, item.info.name, item.info.rootDir);
  if (command) {
    runInTerminal("C# Solution Explorer: Run", command);
  }
}

/**
 * Runs a project in a native OS terminal window (no debugger). Invoked from a project node, or from
 * the status bar / command palette with no argument (the startup project, choosing one if none is
 * set). This is the only way to get a real console for the program — netcoredbg keeps a *debugged*
 * program's output in the Debug Console. A remote window has no OS terminal to open, so there it
 * runs in the integrated one, as it does on a Linux machine without a working terminal.
 */
export async function runProjectInExternalTerminal(item?: unknown): Promise<void> {
  const project = await resolveRunTarget(item);
  if (!project) {
    return;
  }
  const command = await buildRunCommand(project.uri, project.name, project.rootDir);
  if (command && isRemoteWindow()) {
    runInTerminal("C# Solution Explorer: Run", command);
  } else if (command) {
    const terminal = await runInExternalTerminal(project.rootDir.fsPath, command);
    // One that does not work ends right away. Later its exit code is that of the shell in it.
    for (let waited = 0; waited < 2000 && !terminal.failure; waited += 100) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (terminal.failure) {
      notifyTerminalFallback(terminal.failure);
      runInTerminal("C# Solution Explorer: Run", command);
    }
  }
}

/** Builds the `dotnet run` command line (framework + launch profile), or undefined if cancelled. */
async function buildRunCommand(uri: vscode.Uri, name: string, rootDir: vscode.Uri): Promise<string | undefined> {
  const options = await resolveRunOptions(uri, name, rootDir);
  if (!options) {
    return undefined;
  }
  // Profile names legitimately contain spaces ("IIS Express"), so every value is quoted.
  const args = runArguments(options).map((arg) => (arg.startsWith("-") ? arg : `"${arg}"`));
  return [`dotnet run --project "${uri.fsPath}"`, ...args].join(" ");
}

/** Build configuration, framework and launch profile to run a project with, or undefined if cancelled. */
export async function resolveRunOptions(uri: vscode.Uri, name: string, rootDir: vscode.Uri): Promise<RunOptions | undefined> {
  const framework = await resolveRunFramework(uri, name);
  if (framework === CANCELLED) {
    return undefined;
  }
  const profile = await resolveActiveProfileName(uri, rootDir);
  const noProfile = profile === NO_PROFILE;
  return { configuration: getBuildConfiguration(), framework, noProfile, profile: noProfile ? undefined : profile };
}

/** The project to run: the clicked tree node, else the startup project, else a prompt. */
export async function resolveRunTarget(item: unknown): Promise<TargetProject | undefined> {
  const fromNode = resolveOwningProjectUri(item);
  if (fromNode) {
    return projectFromUri(fromNode);
  }
  const startup = getStartupProjectFsPath();
  if (startup) {
    return projectFromUri(vscode.Uri.file(startup));
  }
  return (await promptForStartupProject()) ?? undefined;
}

// Restore and Clean produce no compile results, so they leave the Problems panel as it is.
export function restoreTarget(item: ProjectTreeItem | SolutionTreeItem): void {
  runDotnetInTerminal("C# Solution Explorer: Build", { args: ["restore", item.info.uri.fsPath], reportProblems: false });
}

export function cleanTarget(item: ProjectTreeItem | SolutionTreeItem): void {
  runDotnetInTerminal("C# Solution Explorer: Build", {
    args: ["clean", item.info.uri.fsPath, ...configurationArgs()],
    reportProblems: false,
  });
}

function runInTerminal(name: string, command: string): void {
  // A terminal's environment is fixed at creation, so the node-reuse override has to be passed here
  // rather than prefixed onto `command` — which would have to be spelled differently per shell. A
  // terminal created before the setting changed keeps the old value until it is closed.
  const terminal =
    vscode.window.terminals.find((t) => t.name === name) ??
    vscode.window.createTerminal({ name, env: msbuildNodeEnv() });
  terminal.show();
  terminal.sendText(command);
}
