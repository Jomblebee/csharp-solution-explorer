// Entry point for the C# language server subsystem, kept out of the extension's main activate() so
// the wiring stays focused. Creates the shared state, the controller, the dedicated status UI, and
// the triggers that restart the server when its settings change or the Microsoft C# extension is
// installed/removed.

import * as vscode from "vscode";
import { FileChangeType } from "vscode-languageclient/node";
import { LanguageServerController } from "./languageServerController.js";
import { showLanguageServerMenu } from "./languageServerMenu.js";
import { LanguageServerStatusBar, LanguageServerStatusView } from "./languageServerStatusView.js";
import { ServerStateStore } from "./serverState.js";
import { LIVE_SETTINGS } from "./serverConfiguration.js";
import { FORMATTER_LANGUAGES } from "./formatterContribution.js";
import { getActiveSolution } from "../solutionExplorer/activeSolution/activeSolution.js";
import { onDidChangeBuildConfiguration } from "../solutionExplorer/buildConfiguration/buildConfigurationState.js";
import { fallbackMessage, shouldRegisterFallbackFormatter } from "./formattingFallback.js";

const MS_EXTENSION_ID = "ms-dotnettools.csharp";

export function activateLanguageServer(context: vscode.ExtensionContext): void {
  const state = new ServerStateStore();
  // `{ log: true }` because vscode-languageclient 10 requires a LogOutputChannel for its
  // `outputChannel` option. Side effect on this channel: entries get a timestamp and a level, and
  // VS Code's own log-level picker filters them.
  const output = vscode.window.createOutputChannel("C# Language Server", { log: true });
  const controller = new LanguageServerController(context, state, output);

  const statusView = new LanguageServerStatusView(state);
  const statusBar = new LanguageServerStatusBar(state);

  let settingsNeedingRestart = restartSettings();
  let msExtPresent = Boolean(vscode.extensions.getExtension(MS_EXTENSION_ID));

  context.subscriptions.push(
    state,
    { dispose: () => void controller.dispose() },
    statusBar,
    vscode.window.registerTreeDataProvider("csharpSolutionExplorer.languageServerView", statusView),
    vscode.commands.registerCommand("csharpSolutionExplorer.languageServer.showMenu", () =>
      showLanguageServerMenu(state),
    ),
    // For files the extension has moved or created itself: on Linux, VS Code can miss them in a new folder.
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.filesCreated", (files: string[]) =>
      controller.reportFiles(files, FileChangeType.Created),
    ),
    // Read-only view of the server status (hidden from the palette).
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.languageServerStatus", () => ({ ...state.status })),
    vscode.commands.registerCommand("csharpSolutionExplorer.languageServer.restart", () =>
      controller.restart(),
    ),
    vscode.commands.registerCommand("csharpSolutionExplorer.languageServer.stop", () =>
      controller.stop(),
    ),
    vscode.commands.registerCommand("csharpSolutionExplorer.languageServer.start", () =>
      controller.start(),
    ),
    vscode.commands.registerCommand("csharpSolutionExplorer.languageServer.openSettings", () =>
      vscode.commands.executeCommand(
        "workbench.action.openSettings",
        "csharpSolutionExplorer.languageServer",
      ),
    ),
    vscode.commands.registerCommand("csharpSolutionExplorer.languageServer.showLogs", () =>
      controller.showLogs(),
    ),
    vscode.commands.registerCommand("csharpSolutionExplorer.languageServer.openCacheFolder", () =>
      openCacheFolder(context),
    ),
    vscode.commands.registerCommand("csharpSolutionExplorer.languageServer.clearCache", () =>
      clearCache(controller),
    ),
    // Restart when a language-server setting changes (enable/disable, version, path, log level). The
    // server reads some settings again by itself (LIVE_SETTINGS), so those need no restart.
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration("csharpSolutionExplorer.languageServer")) {
        return;
      }
      const previous = settingsNeedingRestart;
      settingsNeedingRestart = restartSettings();
      if (previous !== settingsNeedingRestart) {
        void controller.restart();
      }
    }),
    // Another build configuration: the server has to load the projects again with it.
    onDidChangeBuildConfiguration(() => void controller.followBuildConfiguration()),
    // Open Solution… / Switch Solution…: reload the server with the new solution. Only once a
    // handshake has run: a server still starting reads the active solution when it gets there.
    { dispose: getActiveSolution().onDidChange(() => {
      const status = state.status;
      const handshakeDone = status.solution !== undefined || status.projects !== undefined || status.awaitingSolution === true;
      const mode = vscode.workspace.getConfiguration("csharpSolutionExplorer.languageServer").get<string>("loadMode", "auto");
      const usesSolution = mode === "auto" || mode === "solution";
      if (handshakeDone && usesSolution && status.solution !== getActiveSolution().activeSolution) {
        void controller.restart();
      }
    }) },
    // Re-evaluate only when the Microsoft C# extension appears/disappears, to avoid needless restarts.
    vscode.extensions.onDidChange(() => {
      const present = Boolean(vscode.extensions.getExtension(MS_EXTENSION_ID));
      if (present !== msExtPresent) {
        msExtPresent = present;
        void controller.restart();
      }
    }),
  );

  registerFallbackFormatter(state, context.subscriptions);

  void controller.start();
}

/** The language-server settings whose change needs a restart, as one comparable string. */
function restartSettings(): string {
  const settings: Record<string, unknown> = { ...vscode.workspace.getConfiguration("csharpSolutionExplorer.languageServer") };
  for (const key of LIVE_SETTINGS) {
    delete settings[key];
  }
  return JSON.stringify(settings);
}

/**
 * Keeps a no-op formatter registered whenever the language server is not running.
 *
 * The manifest names this extension as `editor.defaultFormatter` for C# and Razor unconditionally,
 * but the real providers only exist while the server runs — and it deliberately stands down when the
 * Microsoft C# extension is installed. Without a stand-in, every format request in that state fails
 * with VS Code's "Extension … is configured as formatter but it cannot format 'csharp'-files", which
 * names no cause and offers no way out. So we answer with no edits and, the first time it actually
 * matters in a session, say why.
 *
 * The stand-in and the real providers must never be registered at once: VS Code's default-formatter
 * lookup takes the first provider matching the extension id, so overlapping them would pick by chance.
 */
function registerFallbackFormatter(state: ServerStateStore, subscriptions: vscode.Disposable[]): void {
  const selector = FORMATTER_LANGUAGES.map((language) => ({ language }));
  let registration: vscode.Disposable | undefined;
  let explained = false;

  const provideEdits = (): vscode.TextEdit[] => {
    const message = fallbackMessage(state.status.phase);
    if (message && !explained) {
      explained = true;
      void vscode.window.showWarningMessage(message, "Show Server Status").then((choice) => {
        if (choice) {
          void vscode.commands.executeCommand("csharpSolutionExplorer.languageServerView.focus");
        }
      });
    }
    return [];
  };

  const sync = (): void => {
    const wanted = shouldRegisterFallbackFormatter(state.status.phase);
    if (wanted === Boolean(registration)) {
      return;
    }
    if (wanted) {
      const provider = { provideDocumentFormattingEdits: provideEdits };
      registration = vscode.Disposable.from(
        vscode.languages.registerDocumentFormattingEditProvider(selector, provider),
        vscode.languages.registerDocumentRangeFormattingEditProvider(selector, {
          provideDocumentRangeFormattingEdits: provideEdits,
        }),
      );
    } else {
      registration?.dispose();
      registration = undefined;
      explained = false; // A server that came up and went down again is worth explaining afresh.
    }
  };

  sync();
  subscriptions.push(
    state.onDidChange(sync),
    { dispose: () => registration?.dispose() },
  );
}

/** Confirms, then resets the server cache (stop → delete → re-download the current version). */
async function clearCache(controller: LanguageServerController): Promise<void> {
  const confirm = await vscode.window.showWarningMessage(
    "Clear the C# language server cache? The server will be stopped and the current version re-downloaded (~55 MB).",
    { modal: true },
    "Clear and Re-download",
  );
  if (confirm) {
    await controller.clearCache();
  }
}

/** Opens the global server cache directory in the OS file manager (creating it if absent). */
async function openCacheFolder(context: vscode.ExtensionContext): Promise<void> {
  const dir = vscode.Uri.joinPath(context.globalStorageUri, "roslyn");
  try {
    await vscode.workspace.fs.createDirectory(dir);
  } catch {
    // Directory may already exist; revealing it below is what matters.
  }
  await vscode.commands.executeCommand("revealFileInOS", dir);
}
