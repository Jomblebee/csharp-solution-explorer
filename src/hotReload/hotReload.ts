// "Run with Hot Reload": runs a project with `dotnet watch`, which applies saved changes to the running
// program. No debugger: the runtime takes no such changes while one is attached.

import { execFile } from "node:child_process";
import * as path from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import type { BrowserCoordinator } from "../browser/browserCoordinator.js";
import { prepareBrowserLaunch } from "../browser/prepareLaunch.js";
import { queryProjectOutput } from "../debug/projectOutput.js";
import { errorText } from "../shared/errorText.js";
import { freePort } from "../shared/freePort.js";
import { msbuildNodeEnv } from "../shared/msbuild.js";
import { ForwardedPorts } from "../shared/forwardedPorts.js";
import { isRemoteWindow } from "../shared/remoteWindow.js";
import { withErrorHandling } from "../solutionExplorer/commandUtils.js";
import { resolveRunOptions, resolveRunTarget } from "../solutionExplorer/commands/buildCommands.js";
import { registerNodeCommand } from "../solutionExplorer/commands/nodeCommand.js";
import { resolveActiveProfile } from "../solutionExplorer/launchProfiles/launchProfileCommands.js";
import { resolveWorkingDirectory } from "../solutionExplorer/parsers/launchSettingsReader.js";
import { RUN_WITH_HOT_RELOAD_COMMAND_ID } from "../solutionExplorer/types.js";
import type { TargetProject } from "../solutionExplorer/workspaceProjects.js";
import {
  isRunnable,
  refreshPortNeedsNoCertificate,
  refreshReachable,
  watchArguments,
  watchEnvironment,
  watchProblem,
} from "./watchCommand.js";

interface Run {
  /** Absent while the start is still being prepared. */
  terminal?: vscode.Terminal;
  closed: vscode.EventEmitter<void>;
  browserEnded?: () => void;
}

export function registerHotReload(context: vscode.ExtensionContext, browser: BrowserCoordinator): void {
  const hotReload = new HotReload(browser, noBrowserProgram(context), new ForwardedPorts(context.workspaceState));
  context.subscriptions.push(
    hotReload,
    registerNodeCommand(RUN_WITH_HOT_RELOAD_COMMAND_ID, (item?: unknown) => withErrorHandling(() => hotReload.run(item))),
  );
}

class HotReload implements vscode.Disposable {
  /** By project: one program each, since two would want the same port. */
  private readonly runs = new Map<string, Run>();
  private readonly closed: vscode.Disposable;

  constructor(
    private readonly browser: BrowserCoordinator,
    private readonly noBrowser: string,
    /** By project. */
    private readonly forwardedPorts: ForwardedPorts,
  ) {
    this.closed = vscode.window.onDidCloseTerminal((terminal) => {
      for (const [project, run] of this.runs) {
        if (run.terminal === terminal) {
          this.runs.delete(project);
          run.browserEnded?.();
          run.closed.fire();
        }
      }
    });
  }

  dispose(): void {
    this.closed.dispose();
    for (const { terminal } of this.runs.values()) {
      terminal?.dispose();
    }
  }

  async run(item?: unknown): Promise<void> {
    const project = await resolveRunTarget(item);
    if (project) {
      await this.runProject(project);
    }
  }

  private async runProject(project: TargetProject): Promise<void> {
    const key = project.uri.fsPath;
    const running = this.runs.get(key);
    if (running?.terminal) {
      void withErrorHandling(() => this.offerStop(project, running));
      return;
    }
    // Takes the place of a start that is still being prepared: that one may wait for an answer nobody gives.
    const run: Run = { closed: new vscode.EventEmitter() };
    this.runs.set(key, run);
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `Starting ${project.name} with Hot Reload…` },
        () => this.start(project, run),
      );
    } finally {
      if (!run.terminal && this.runs.get(key) === run) {
        this.runs.delete(key);
      }
    }
  }

  /** Changes arrive by themselves, so a second start only shows the program there is. */
  private async offerStop(project: TargetProject, run: Run): Promise<void> {
    run.terminal?.show(true);
    const choice = await vscode.window.showInformationMessage(
      `${project.name} is already running with Hot Reload. Save a file to apply it.`,
      "Restart",
      "Stop",
    );
    if (choice && this.runs.get(project.uri.fsPath) === run) {
      const closed = new Promise<void>((resolve) => run.closed.event(resolve));
      run.terminal?.dispose();
      await closed;
    }
    if (choice === "Restart") {
      await this.runProject(project);
    }
  }

  private async start(project: TargetProject, run: Run): Promise<void> {
    const options = await resolveRunOptions(project.uri, project.name, project.rootDir);
    if (!options) {
      return;
    }
    const [watch, output, profile] = await Promise.all([
      askWatch(project.rootDir.fsPath),
      // Caught below: with an SDK that does not work this fails too, and says less.
      queryProjectOutput(project.uri.fsPath, options.framework, options.configuration).catch((err: unknown) => errorText(err)),
      resolveActiveProfile(project),
    ]);
    if (watch.problem !== undefined || typeof output === "string") {
      throw new Error(watch.problem ?? String(output));
    }
    if (!isRunnable(output.outputType)) {
      throw new Error(`${project.name} is a class library, which cannot be started. Choose another project.`);
    }
    if (output.optimized) {
      const USE_DEBUG = "Use Debug";
      const choice = await vscode.window.showWarningMessage(
        `${options.configuration} builds ${project.name} optimized, and Hot Reload cannot change an optimized program.`,
        USE_DEBUG,
      );
      if (choice !== USE_DEBUG) {
        return;
      }
      options.configuration = "Debug";
    }
    const env = profile?.env ?? {};
    // Asked for also when the profile wants no browser: another run may hold the address all the same.
    const plan = await prepareBrowserLaunch({
      project: project.uri.fsPath,
      profile: profile && { ...profile, launchBrowser: true },
      env,
      webAssembly: output.webAssembly,
      running: false,
    });
    if (plan === "cancelled") {
      return;
    }
    const refreshPort =
      isRemoteWindow() && (env.ASPNETCORE_URLS || output.webAssembly)
        ? await this.forwardRefreshPort(project, watch.version)
        : undefined;
    if (this.runs.get(project.uri.fsPath) !== run) {
      return;
    }

    const terminal = vscode.window.createTerminal({
      name: `Hot Reload: ${project.name}`,
      iconPath: new vscode.ThemeIcon("flame"),
      // No shell in between: nothing to quote, and the terminal ends together with the program.
      shellPath: "dotnet",
      shellArgs: watchArguments(project.uri.fsPath, options),
      cwd: resolveWorkingDirectory(profile?.workingDirectory, project.rootDir.fsPath),
      env: { ...msbuildNodeEnv(), ...watchEnvironment(this.noBrowser, refreshPort) },
      message: "Save a file to apply it to the running program. Ctrl+C or closing this terminal stops the program.",
      // Otherwise VS Code would keep the program over a window reload, where nobody looks after it.
      isTransient: true,
    });
    run.terminal = terminal;
    terminal.show(true);
    if (plan && (profile?.launchBrowser || output.webAssembly === "standalone")) {
      run.browserEnded = this.browser.accompany(plan, () => terminal.dispose());
    }
  }

  /**
   * The page asks `dotnet watch` for changes on a port of its own, which has to arrive on the user's computer too.
   * Returns undefined when `dotnet watch` has to choose the port itself.
   */
  private async forwardRefreshPort(project: TargetProject, sdkVersion: string): Promise<number | undefined> {
    if (refreshPortNeedsNoCertificate(sdkVersion) && (await hasDeveloperCertificate(project.rootDir.fsPath))) {
      void vscode.window.showWarningMessage(
        "The page in the browser may not follow your changes by itself: with an HTTPS developer certificate, this .NET SDK " +
          "cannot use a port that is forwarded to your computer. Reload the page after a change, or update to .NET SDK 10.0.300 or later.",
      );
      return undefined;
    }
    const port = await freePort(this.forwardedPorts.get(project.uri.fsPath));
    const reachable = await forwardPort(port);
    await this.forwardedPorts.set(project.uri.fsPath, reachable ? port : undefined);
    return port;
  }
}

/** Windows has no `true`. */
function noBrowserProgram(context: vscode.ExtensionContext): string {
  return process.platform === "win32" ? path.join(context.extensionPath, "resources", "no-browser.cmd") : "true";
}

async function askWatch(cwd: string): Promise<{ version: string; problem?: string }> {
  try {
    const { stdout } = await promisify(execFile)("dotnet", ["watch", "--version"], { cwd, windowsHide: true });
    return { version: stdout, problem: watchProblem({ ok: true, output: stdout }) };
  } catch (err) {
    const { code, stderr } = err as { code?: unknown; stderr?: string };
    const problem =
      code === "ENOENT"
        ? "The 'dotnet' CLI was not found on PATH. Install the .NET SDK to use Hot Reload."
        : watchProblem({ ok: false, output: stderr || errorText(err) });
    return { version: "", problem };
  }
}

/** Asks as `dotnet watch` does, which opens an https port only then. */
async function hasDeveloperCertificate(cwd: string): Promise<boolean> {
  return promisify(execFile)("dotnet", ["dev-certs", "https", "--check", "--quiet"], { cwd, windowsHide: true }).then(
    () => true,
    () => false,
  );
}

/** Returns whether the user's computer reaches the port under the same number. */
async function forwardPort(port: number): Promise<boolean> {
  const external = await vscode.env.asExternalUri(vscode.Uri.parse(`http://localhost:${port}`)).then(
    (uri) => uri,
    () => undefined,
  );
  const reachable = external !== undefined && refreshReachable(external, port);
  if (!reachable) {
    void vscode.window.showWarningMessage(
      `The page in the browser cannot follow your changes by itself, because port ${port} could not be forwarded to your ` +
        "computer under the same number. Reload the page after a change, or start Hot Reload again to try another port.",
    );
  }
  return reachable;
}
