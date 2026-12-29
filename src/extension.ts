import * as vscode from "vscode";
import { registerBrowserSelection } from "./browser/browserStatusBar.js";
import { initBuildProblems } from "./solutionExplorer/buildProblems/buildProblems.js";
import { activateDebugger } from "./debug/activate.js";
import { activateLanguageServer } from "./languageServer/activate.js";
import { NUGET_MANAGER_VIEW_TYPE, NugetManagerPanel } from "./nuget/nugetManagerPanel.js";
import { OPTIONS_VIEW_TYPE, OptionsPanel } from "./options/optionsPanel.js";
import {
  PROJECT_PROPERTIES_VIEW_TYPE,
  ProjectPropertiesPanel,
} from "./solutionExplorer/projectProperties/projectPropertiesPanel.js";
import { configureMsbuild } from "./shared/msbuild.js";
import { activateTestExplorer } from "./testExplorer/activate.js";
import { registerSolutionExplorerCommands } from "./solutionExplorer/commands/commands.js";
import { registerRunControls } from "./solutionExplorer/runControls/registerRunControls.js";
import { checkDotnetSdk } from "./solutionExplorer/dotnetSdkNotifier.js";
import { opensFile } from "./solutionExplorer/tree/treeReveal.js";
import { SolutionTreeDragAndDropController } from "./solutionExplorer/tree/dragAndDropController.js";
import {
  disposeLaunchProfileState,
  initLaunchProfileState,
  setStartupProject,
  setStartupScope,
  getStartupProjectFsPath,
  onDidChangeLaunchProfileState,
} from "./solutionExplorer/launchProfiles/launchProfileState.js";
import { LaunchProfileStatusBar } from "./solutionExplorer/launchProfiles/launchProfileStatusBar.js";
import { BuildConfigurationStatusBar } from "./solutionExplorer/buildConfiguration/buildConfigurationStatusBar.js";
import {
  disposeBuildConfiguration,
  initBuildConfiguration,
} from "./solutionExplorer/buildConfiguration/buildConfigurationState.js";
import { SELECT_BUILD_CONFIGURATION_COMMAND_ID } from "./solutionExplorer/types.js";
import { SolutionTreeDataProvider } from "./solutionExplorer/tree/solutionTreeDataProvider.js";
import { SolutionExplorerTreeItem } from "./solutionExplorer/tree/treeItems.js";
import { findWorkspaceProjects } from "./solutionExplorer/workspaceProjects.js";
import { initActiveSolution } from "./solutionExplorer/activeSolution/activeSolution.js";
import type { ActiveSolutionState } from "./solutionExplorer/activeSolution/activeSolutionState.js";
import { registerProblemMarkers } from "./solutionExplorer/problemMarkers/problemMarkers.js";
import { registerErrorList } from "./errorList/errorListView.js";
import { count, perfSnapshot, resetPerfStats } from "./shared/perfStats.js";

export function activate(context: vscode.ExtensionContext): void {
  // Must precede everything that spawns `dotnet`: the build settings decide the environment those
  // processes get (see shared/msbuild.ts for why worker-node reuse is off by default).
  registerBuildSettings(context);
  // Before anything can build: every build reports its errors and warnings to the Problems panel.
  initBuildProblems(context);

  // Must precede the provider: it reads the startup project synchronously while building nodes,
  // so hydrating later would leave the first render undecorated.
  initLaunchProfileState(context);
  // Same for the build configuration that every build/run/test/debug start reads.
  initBuildConfiguration(context);
  // Before the tree and the language server: both work on the active solution.
  const activeSolution = initActiveSolution(context);

  const provider = new SolutionTreeDataProvider();
  const treeView = vscode.window.createTreeView("csharpSolutionExplorer.view", {
    treeDataProvider: provider,
    dragAndDropController: new SolutionTreeDragAndDropController(provider),
    // The title-bar Collapse All button, as in Visual Studio's Solution Explorer.
    showCollapseAll: true,
  });

  const problemMarkers = registerProblemMarkers((listener) => activeSolution.onDidChange(listener));
  context.subscriptions.push(
    problemMarkers.disposable,
    registerErrorList(
      context,
      (fsPath) => problemMarkers.provider.projectOf(fsPath),
      problemMarkers.provider.onDidChangeProjects,
    ),
  );
  void vscode.commands.executeCommand("setContext", "csharpSolutionExplorer.errorListAvailable", true);

  registerSolutionExplorerCommands(context, provider, treeView);
  registerRunControls(context, provider, treeView);
  registerAutoReveal(context, provider, treeView);
  registerBrowserSelection(context);

  context.subscriptions.push(
    provider,
    treeView,
    new LaunchProfileStatusBar(),
    new BuildConfigurationStatusBar(SELECT_BUILD_CONFIGURATION_COMMAND_ID),
    // Redraw the startup decoration when the startup project changes.
    onDidChangeLaunchProfileState(() => provider.refresh()),
    // Show the chosen solution (or the start page) as soon as the choice changes.
    { dispose: activeSolution.onDidChange(() => provider.refresh()) },
    // Every solution has its own startup project, as in Visual Studio.
    { dispose: activeSolution.onDidChange(() => followStartupScope(activeSolution)) },
    // For the performance run (test/perf/): how often the busy spots ran and how long they took;
    // "reset" starts counting afresh (hidden from the palette).
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.perfStats", (action?: "reset") => {
      if (action === "reset") {
        resetPerfStats();
      }
      return perfSnapshot();
    }),
    vscode.languages.onDidChangeDiagnostics((event) => {
      count("diagnostics: change events");
      count("diagnostics: files changed", event.uris.length);
    }),
    // Read-only view of the active solution for the integration tests (hidden from the palette).
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.activeSolution", async () => ({
      resolution: activeSolution.current,
      choicePending: activeSolution.choicePending,
      projects: (await findWorkspaceProjects()).map((project) => project.name),
      startupProject: getStartupProjectFsPath(),
    })),
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.setStartupProject", setStartupProject),
    { dispose: disposeLaunchProfileState },
    { dispose: disposeBuildConfiguration },
    // Bring the NuGet manager back with its solution after a window reload, instead of an empty panel.
    vscode.window.registerWebviewPanelSerializer(NUGET_MANAGER_VIEW_TYPE, {
      deserializeWebviewPanel: (panel, state: unknown) =>
        NugetManagerPanel.revive(panel, context, provider, state as { solutionFsPath?: string } | undefined),
    }),
    // Bring a Project Properties panel back to its project, or close it if that project is gone.
    vscode.window.registerWebviewPanelSerializer(PROJECT_PROPERTIES_VIEW_TYPE, {
      deserializeWebviewPanel: (panel, state: unknown) =>
        ProjectPropertiesPanel.revive(panel, context, state as { projectFsPath?: string; framework?: string } | undefined),
    }),
    // Restore the Options panel on the scope tab the user left it on.
    vscode.window.registerWebviewPanelSerializer(OPTIONS_VIEW_TYPE, {
      deserializeWebviewPanel: (panel, state: unknown) => {
        OptionsPanel.revive(panel, context, state as { scope?: "user" | "workspace" } | undefined);
        return Promise.resolve();
      },
    }),
  );

  void activeSolution.refresh().then(() => followStartupScope(activeSolution));

  // The bundled C# language server (Roslyn): downloads on first use and runs unless the Microsoft
  // C# extension is present. Best-effort — never blocks activation of the Solution Explorer.
  activateLanguageServer(context);

  // The .NET debugger (netcoredbg): the adapter is downloaded on the first debug session, never at
  // activation.
  activateDebugger(context);

  // The native Test Explorer: lists test projects, runs them with `dotnet test`, and debugs
  // individual tests by attaching netcoredbg. Off when its config flag is disabled.
  activateTestExplorer(context);

  // Non-blocking, best-effort: warn once at startup if no SDK matching the solution's needs is installed.
  void checkDotnetSdk();
}

/**
 * Shows the active solution's own startup project. While a choice is pending nothing changes, so the
 * solution picked next gets its own (or the one from before per-solution startup projects).
 */
function followStartupScope(activeSolution: ActiveSolutionState): void {
  if (!activeSolution.choicePending) {
    setStartupScope(activeSolution.activeSolution);
  }
}

/**
 * Pushes the `csharpSolutionExplorer.build.*` settings into the (vscode-free) msbuild module and
 * keeps them current. Re-read on every change rather than per spawn, so the spawn sites stay
 * synchronous and testable without a vscode stub.
 */
function registerBuildSettings(context: vscode.ExtensionContext): void {
  const apply = (): void => {
    const config = vscode.workspace.getConfiguration("csharpSolutionExplorer.build");
    configureMsbuild({
      reuseNodes: config.get<boolean>("reuseMsBuildNodes", false),
      maxCpuCount: config.get<number>("maxCpuCount", 0),
    });
  };
  apply();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("csharpSolutionExplorer.build")) {
        apply();
      }
    }),
  );
}

/** Selects the active editor's file in the tree when `csharpSolutionExplorer.autoReveal` is on. */
function registerAutoReveal(
  context: vscode.ExtensionContext,
  provider: SolutionTreeDataProvider,
  treeView: vscode.TreeView<SolutionExplorerTreeItem>,
): void {
  const revealActive = async (editor: vscode.TextEditor | undefined): Promise<void> => {
    const autoReveal = vscode.workspace
      .getConfiguration("csharpSolutionExplorer")
      .get<boolean>("autoReveal", true);
    if (!autoReveal || !editor || !treeView.visible || editor.document.uri.scheme !== "file") {
      return;
    }
    // Opened from the tree, which keeps the focus: moving the selection now would turn a following
    // Delete on a project reference into one on the referenced project.
    if (opensFile(treeView.selection, editor.document.uri.fsPath)) {
      return;
    }
    try {
      const item = await provider.findTreeItem(editor.document.uri);
      if (item) {
        // No `expand: true`: reveal always expands ancestors so the file becomes visible (e.g. a
        // nested child's parent), but we must not expand the target node itself — otherwise focusing
        // a nesting parent (e.g. a .razor with companions) would auto-expand it on every open.
        await provider.reveal(treeView, item, { select: true, focus: false });
      }
    } catch {
      // Auto-reveal is best-effort; a transient tree/read error must not surface to the user.
    }
  };

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => void revealActive(editor)),
    // Also sync when the view becomes visible, so switching to it lands on the current file.
    treeView.onDidChangeVisibility((e) => {
      provider.setViewVisible(e.visible);
      if (e.visible) {
        void revealActive(vscode.window.activeTextEditor);
      }
    }),
  );
}

export function deactivate(): void {
  // Disposables are released via context.subscriptions; nothing else to clean up.
}
