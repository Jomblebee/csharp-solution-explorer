// Wires up the debugger: the adapter factory, the configuration provider (registered twice — see
// below), and the debug-related commands. Mirrors `languageServer/activate.ts`.

import * as vscode from "vscode";
import { BrowserCoordinator } from "../browser/browserCoordinator.js";
import { DiagnosticsView } from "../diagnostics/diagnosticsView.js";
import { registerHotReload } from "../hotReload/hotReload.js";
import { clearDebuggerCache } from "./netcoredbgDownloader.js";
import { DEBUG_TYPE, unpackConfig } from "./debugConfig.js";
import { NetcoredbgConfigurationProvider, setAsDefaultDebugger } from "./debugConfigurationProvider.js";
import { CONFIG_SECTION } from "./debugSettings.js";
import { DebuggerStateStore } from "./debugState.js";
import type { TerminalHost } from "./externalTerminal/attachTerminal.js";
import { startDebuggingInExternalTerminal } from "./externalTerminal/externalTerminalDebug.js";
import { disposeDebugTerminals, forgetDebugTerminal, releaseDebugTerminal } from "./externalTerminal/integratedTerminal.js";
import { registerF5Ownership } from "./f5Ownership.js";
import { NetcoredbgDescriptorFactory } from "./netcoredbgAdapter.js";

export function activateDebugger(context: vscode.ExtensionContext): void {
  const enabled = vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>("enabled", true);
  // Created unconditionally (cheap: an event emitter and an output channel) so the F5 external-
  // terminal flow can reuse the same instances whether it is reached from that command or from F5
  // itself — `startDebugging` below never calls it when `enabled` is false.
  const state = new DebuggerStateStore();
  const output = vscode.window.createOutputChannel("C# Debugger");
  const startupHook = context.asAbsolutePath("resources/startupHook/CSharpSolutionExplorer.StartupHook.dll");
  const browser = new BrowserCoordinator(context, output, DEBUG_TYPE);
  context.subscriptions.push(
    state,
    output,
    browser,
    // The browser windows F5 opened, for the integration tests (hidden from the palette).
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.browserWindows", (action?: "closePages") =>
      browser.testAccess(action),
    ),
  );

  // Wired up even when the debugger is off: it reads `enabled` as a snapshot and simply never claims
  // F5, while its commands stay in the palette and defer to VS Code's own actions.
  registerF5Ownership(context, {
    debuggerEnabled: enabled,
    startInTerminal: (host, withoutDebugging) =>
      startDebuggingInExternalTerminal(state, output, browser, startupHook, host, withoutDebugging),
  });
  registerHotReload(context, browser);
  if (!enabled) {
    return;
  }

  const diagnostics = new DiagnosticsView(context.extensionUri, output);
  context.subscriptions.push(
    diagnostics,
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.diagnostics", (action?: "snapshot") =>
      action === "snapshot" ? diagnostics.takeSnapshot() : diagnostics.current(),
    ),
  );

  const provider = new NetcoredbgConfigurationProvider(state, output, browser);
  const toRestart = new Map<string, { config: vscode.DebugConfiguration; slowStart: boolean }>();
  const startAgain = async (session: vscode.DebugSession, config: vscode.DebugConfiguration, slowStart: boolean): Promise<void> => {
    const { terminalHost, withoutDebugging, noDebug, project, targetFramework } = session.configuration;
    if (config.restartWith === undefined) {
      await startDebuggingInExternalTerminal(state, output, browser, startupHook, terminalHost as TerminalHost, withoutDebugging === true, project as string);
      return;
    }
    const again = unpackConfig(config.restartWith as string) as vscode.DebugConfiguration;
    provider.restarted = { name: again.name, project, targetFramework, slowStart };
    try {
      await vscode.debug.startDebugging(session.workspaceFolder, again, { noDebug });
    } finally {
      provider.restarted = undefined;
      // Does nothing when the new run has taken the window.
      browser.restartFailed(project as string);
    }
  };

  context.subscriptions.push(
    vscode.debug.registerDebugAdapterDescriptorFactory(
      DEBUG_TYPE,
      new NetcoredbgDescriptorFactory(context, state, output, (session, config, slowStart = false) => {
        if (!slowStart) {
          output.appendLine("Restart requested: the program starts again once it has ended.");
        }
        toRestart.set(session.id, { config, slowStart });
      }),
    ),
    // The full provider (resolve hooks + provideDebugConfigurations) is registered for the default
    // kind, so its resolve hooks run exactly once per session. The Dynamic kind — which fills the
    // F5 picker / Run and Debug dropdown when there is no launch.json — gets a *provide-only* object:
    // VS Code chains resolve hooks across every registration, so registering the same provider twice
    // would run resolve twice, and the second pass sees the already-resolved config (which no longer
    // carries `project`) and aborts the whole session.
    //
    // The two registrations deliberately provide *different* lists — don't merge them back together.
    // The default kind seeds a newly written launch.json, where every returned entry lands in the
    // file, so it yields one project-less entry. The Dynamic kind only fills a picker and writes
    // nothing, so it lists every project.
    vscode.debug.registerDebugConfigurationProvider(DEBUG_TYPE, provider),
    vscode.debug.registerDebugConfigurationProvider(
      DEBUG_TYPE,
      { provideDebugConfigurations: () => provider.provideDynamicConfigurations() },
      vscode.DebugConfigurationProviderTriggerKind.Dynamic,
    ),
    vscode.commands.registerCommand("csharpSolutionExplorer.debug.setAsDefault", () => setAsDefaultDebugger()),
    vscode.commands.registerCommand("csharpSolutionExplorer.debug.startInExternalTerminal", () =>
      startDebuggingInExternalTerminal(state, output, browser, startupHook),
    ),
    vscode.commands.registerCommand("csharpSolutionExplorer.debug.showLogs", () => output.show(true)),
    vscode.commands.registerCommand("csharpSolutionExplorer.debug.clearCache", async () => {
      await clearDebuggerCache(context.globalStorageUri);
      vscode.window.showInformationMessage("The downloaded .NET debugger was removed. It will be fetched again on the next debug session.");
    }),
    vscode.debug.onDidTerminateDebugSession((session) => {
      if (session.type === DEBUG_TYPE) {
        state.set({ phase: "idle" });
        // Set by startDebuggingInExternalTerminal for the integrated host only; undefined everywhere
        // else, which releaseDebugTerminal ignores. Frees the terminal so the next run reuses it
        // instead of opening another one.
        releaseDebugTerminal(session.configuration.terminalName as string | undefined);
        const again = toRestart.get(session.id);
        if (again) {
          toRestart.delete(session.id);
          void startAgain(session, again.config, again.slowStart);
        }
      }
    }),
    // A terminal the user closed by hand must not stay in the pool — reusing it would silently do
    // nothing. `disposeDebugTerminals` then closes whatever is left when the extension shuts down.
    vscode.window.onDidCloseTerminal(forgetDebugTerminal),
    { dispose: disposeDebugTerminals },
  );
}
