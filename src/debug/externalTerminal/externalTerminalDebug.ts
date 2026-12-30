// Drives the "Debug Startup Project in External Terminal" command: build, resolve the launch
// profile, spawn the program in a real OS terminal (see attachTerminal.ts), then have netcoredbg
// `attach` to it instead of `launch`-ing and owning it — the only way to get real console I/O while
// debugging, since netcoredbg always funnels a launched program's output into the Debug Console.
//
// Deliberately bypasses NetcoredbgConfigurationProvider's resolve hooks (which are launch-shaped
// throughout) and drives the same MSBuild/profile resolution steps directly instead. The provider
// still passes an `attach`-request config straight through unresolved — see its pass-through guard.

import * as vscode from "vscode";
import { CANCELLED, resolveRunFramework } from "../../solutionExplorer/commandUtils.js";
import { build } from "../../solutionExplorer/dotnetCli.js";
import { makeReporter } from "../../shared/httpDownload.js";
import { resolveActiveProfile } from "../../solutionExplorer/launchProfiles/launchProfileCommands.js";
import {
  findWorkspaceProjects,
  projectFromUri,
  promptForStartupProject,
  TargetProject,
} from "../../solutionExplorer/workspaceProjects.js";
import { getStartupProjectFsPath } from "../../solutionExplorer/launchProfiles/launchProfileState.js";
import { getBuildConfiguration } from "../../solutionExplorer/buildConfiguration/buildConfigurationState.js";
import { isProcessAlive, TerminalFailedError } from "./attachPidFile.js";
import { spawnForAttach, TerminalHost } from "./attachTerminal.js";
import { releaseDebugTerminal } from "./integratedTerminal.js";
import { notifyTerminalFallback } from "./terminalFallback.js";
import { usableStartupHook } from "./startupHook.js";
import { buildExternalAttachConfig, buildLaunchConfig, DEBUG_TYPE } from "../debugConfig.js";
import { CONFIG_SECTION } from "../debugSettings.js";
import { usableTerminalHost } from "../f5Policy.js";
import { isRemoteWindow } from "../../shared/remoteWindow.js";
import { notifyBuildFailed } from "../buildFailedNotification.js";
import { canSkipBuild, outputMissing, recordingBuild } from "../buildSkip.js";
import { DebuggerStateStore } from "../debugState.js";
import { AmbiguousFrameworkError, queryProjectOutput } from "../projectOutput.js";
import { errorText } from "../../shared/errorText.js";
import type { BrowserCoordinator } from "../../browser/browserCoordinator.js";
import { prepareBrowserLaunch } from "../../browser/prepareLaunch.js";

export async function startDebuggingInExternalTerminal(
  state: DebuggerStateStore,
  output: vscode.OutputChannel,
  browser: BrowserCoordinator,
  /** Path of our .NET start-up hook, which holds the program until the debugger is attached. */
  startupHook: string,
  wantedHost: TerminalHost = "external",
  withoutDebugging = false,
  /** For a restart: the session's own project, whatever the startup project is by now. */
  projectPath?: string,
): Promise<void> {
  const project = projectPath ? projectFromUri(vscode.Uri.file(projectPath)) : await resolveStartupProject();
  if (!project) {
    return;
  }
  const host = usableTerminalHost(wantedHost, isRemoteWindow());
  if (!(await start(project, state, output, browser, startupHook, host, withoutDebugging))) {
    browser.restartFailed(project.uri.fsPath);
  }
}

/** False when the program did not start. */
async function start(
  project: TargetProject,
  state: DebuggerStateStore,
  output: vscode.OutputChannel,
  browser: BrowserCoordinator,
  startupHook: string,
  wantedHost: TerminalHost,
  withoutDebugging: boolean,
): Promise<boolean> {
  let host = wantedHost;
  const terminalLabel = (): string => (host === "integrated" ? "integrated terminal" : "external terminal");
  // Named per project so each project keeps its own console, and so a repeat run reuses that same
  // terminal instead of adding another one — see integratedTerminal.ts. Only the integrated host has
  // a terminal the extension owns: an OS window is nobody's to reuse.
  const terminalName = (): string | undefined => (host === "integrated" ? `C#: ${project.name}` : undefined);

  const framework = await resolveRunFramework(project.uri, project.name);
  if (framework === CANCELLED) {
    return false;
  }

  // Short status lines, replayed into the session's own Debug Console once it exists (see
  // netcoredbgProxy.ts's `preSessionLog` handling) — everything here happens before any debug
  // session/adapter does, so there is nowhere else to show it live. Full build output stays in the
  // "C# Debugger" output channel only: too long/noisy for the Debug Console.
  const log: string[] = [];
  const note = (line: string): void => {
    log.push(line);
    output.appendLine(line);
  };

  const configuration = getBuildConfiguration();
  // Returns false (after reporting) when the build failed and debugging must not start.
  const buildFirst = (): Promise<boolean> =>
    recordingBuild(project.uri.fsPath, configuration, framework, async () => {
      state.set({ phase: "building", activity: `Building ${project.name}…` });
      note(`Building ${project.name}…`);
      // Only the mid-build stage transitions are noted here — the "Building X…"/"Build succeeded."
      // bookends are already covered by the note() calls right before/after this withProgress call.
      let lastNotedStage: string | undefined;
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Building ${project.name}…`, cancellable: false },
        (progress) => {
          const report = makeReporter(progress);
          return build(project.uri.fsPath, {
            framework,
            configuration,
            onProgress: (message, fraction) => {
              report(message, fraction);
              if (message === undefined) {
                return;
              }
              state.update({ activity: message });
              const isStageMarker = message === "Restoring…" || message.startsWith("Compiling…");
              if (isStageMarker && message !== lastNotedStage) {
                lastNotedStage = message;
                note(message);
              }
            },
          });
        },
      );
      output.appendLine(result.output);
      if (!result.ok) {
        state.set({ phase: "failed", detail: "The build failed." });
        notifyBuildFailed(vscode.window.showErrorMessage, `Build failed for ${project.name}. Debugging was not started.`, {
          "Show Output": () => output.show(true),
        });
        return false;
      }
      note("Build succeeded.");
      return true;
    });

  try {
    const shouldBuild = vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>("buildBeforeLaunch", true);
    const skipped = shouldBuild && (await canSkipBuild(project.uri.fsPath, configuration, framework, note));
    if (shouldBuild && !skipped && !(await buildFirst())) {
      return false;
    }

    state.update({ phase: "debugging", activity: `Resolving ${project.name}…` });
    let projectOutput = await queryProjectOutput(project.uri.fsPath, framework, configuration);
    if (skipped && outputMissing(projectOutput.program)) {
      note(`Building after all: ${projectOutput.program} is missing.`);
      if (!(await buildFirst())) {
        return false;
      }
      projectOutput = await queryProjectOutput(project.uri.fsPath, framework, configuration);
    }
    if (projectOutput.webAssembly === "standalone") {
      // Nothing here runs in a terminal: the program is in the browser, its server in the Debug Console.
      return await vscode.debug.startDebugging(
        folderFor(project),
        {
          type: DEBUG_TYPE,
          request: "launch",
          name: `C#: ${project.name}`,
          project: project.uri.fsPath,
          targetFramework: framework,
        },
        { noDebug: withoutDebugging },
      );
    }
    const profile = await resolveActiveProfile(project);
    const launch = buildLaunchConfig({
      name: `C#: ${project.name}`,
      output: projectOutput,
      profile,
      projectRootDir: project.rootDir.fsPath,
    });

    const browserLaunch = await prepareBrowserLaunch({
      project: project.uri.fsPath,
      profile,
      env: launch.env,
      webAssembly: projectOutput.webAssembly,
      running: browser.isRunning(project.uri.fsPath),
    });
    if (browserLaunch === "cancelled") {
      state.set({ phase: "idle" });
      return false;
    }

    // Ctrl+F5 stops nowhere, so it need not wait for the debugger either.
    const hook = withoutDebugging ? undefined : await usableStartupHook(startupHook, launch.program);
    const spawnProgram = (): Promise<number> => {
      state.update({ activity: `Starting ${project.name} in an ${terminalLabel()}…` });
      note(`Starting ${project.name} in an ${terminalLabel()}…`);
      return spawnForAttach({
        cwd: launch.cwd,
        program: launch.program,
        args: launch.args,
        env: launch.env,
        startupHook: hook,
        host,
        terminalName: terminalName(),
      });
    };
    const pid = await spawnProgram().catch((err: unknown) => {
      if (!(err instanceof TerminalFailedError)) {
        throw err;
      }
      note(`No external terminal: ${err.message}.`);
      notifyTerminalFallback(err.message);
      host = "integrated";
      return spawnProgram();
    });

    // Not a failure: a short program is over before anyone can attach, and its terminal shows what it said.
    if (!isProcessAlive(pid)) {
      output.appendLine(`${project.name} ended before the debugger was attached.`);
      releaseDebugTerminal(terminalName());
      state.set({ phase: "idle" });
      return false;
    }
    note(`Attaching to pid ${pid} (${launch.program}).`);
    state.update({ activity: `Attaching to pid ${pid}…` });
    const started = await vscode.debug.startDebugging(
      folderFor(project),
      {
        ...buildExternalAttachConfig(`C#: ${project.name} (${terminalLabel()})`, launch.program, pid),
        internalConsoleOptions: "openOnSessionStart",
        // Read by netcoredbgAdapter.ts to rewrite the disguised `launch` into a real `attach`, to make
        // Stop terminate the process instead of just detaching, and to replay `log` into the session's
        // Debug Console — see buildExternalAttachConfig's doc comment for why the request is disguised.
        ownsExternalProcess: true,
        preSessionLog: log,
        // Read back in activate.ts's onDidTerminateDebugSession to hand the terminal back for reuse —
        // the session object is the only thing that outlives this function and knows the run ended.
        ...(host === "integrated" ? { terminalName: terminalName() } : {}),
        // Read for a restart, which runs this whole flow again (see activate.ts).
        project: project.uri.fsPath,
        terminalHost: host,
        withoutDebugging,
        browserLaunch,
      },
      // VS Code keeps the breakpoints to itself then; the proxy answers whatever still stops the program.
      { noDebug: withoutDebugging },
    );
    if (!started) {
      // No session started, so none will ever terminate: release here, or the terminal stays marked
      // busy forever and the next run opens a second one.
      releaseDebugTerminal(terminalName());
      state.set(
        isProcessAlive(pid) ? { phase: "failed", detail: "netcoredbg could not attach to the external process." } : { phase: "idle" },
      );
    }
    return started;
  } catch (err) {
    // Same reason as the `!started` branch — this also covers spawnForAttach's pidfile timeout.
    releaseDebugTerminal(terminalName());
    const message = err instanceof AmbiguousFrameworkError ? err.message : errorText(err);
    state.set({ phase: "failed", detail: message });
    vscode.window.showErrorMessage(`C# Solution Explorer: ${message}`);
    return false;
  }
}

async function resolveStartupProject(): Promise<TargetProject | undefined> {
  const startup = getStartupProjectFsPath();
  if (startup) {
    return projectFromUri(vscode.Uri.file(startup));
  }
  const projects = await findWorkspaceProjects();
  if (projects.length === 0) {
    vscode.window.showInformationMessage("No C# project was found in this workspace, so there is nothing to debug.");
    return undefined;
  }
  if (projects.length === 1) {
    return projects[0];
  }
  return promptForStartupProject();
}

/** The session's folder — decides `${workspaceFolder}` substitution and multi-root attribution. */
function folderFor(project: TargetProject): vscode.WorkspaceFolder | undefined {
  return vscode.workspace.getWorkspaceFolder(project.uri) ?? vscode.workspace.workspaceFolders?.[0];
}
