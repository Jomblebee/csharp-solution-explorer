// Wires the vscode-languageclient to the Roslyn server: builds the client, performs the
// non-standard "open workspace" handshake, and handles the server's request to restore projects so
// external (NuGet) references resolve. The file discovery reuses the same globs the tree uses.

import * as path from "node:path";
import * as vscode from "vscode";
import { WorkspaceEdit as LspWorkspaceEdit, vsdiag } from "vscode-languageclient";
import {
  CloseAction,
  CloseHandlerResult,
  ErrorAction,
  ErrorHandlerResult,
  LanguageClient,
  LanguageClientOptions,
  RevealOutputChannelOn,
  ServerOptions,
} from "vscode-languageclient/node";
import { restore } from "../solutionExplorer/dotnetCli.js";
import { findWorkspaceFiles } from "../solutionExplorer/solutionDiscovery.js";
import { getActiveSolution } from "../solutionExplorer/activeSolution/activeSolution.js";
import { msbuildEnv } from "../shared/msbuild.js";
import { ResolvedServer } from "./roslynDownloader.js";
import { registerAttachDebuggerHandler, registerRunTestsCommand } from "./runTests.js";
import { decideHandshake, HandshakeAction, LoadMode } from "./roslynHandshake.js";
import { buildServerLaunch, RazorLaunch } from "./roslynServer.js";
import { ServerStateStore } from "./serverState.js";
import { toProtocolUri } from "./protocolUri.js";
import { enableOnAutoInsert } from "./onAutoInsert.js";
import { HoverFeature } from "./hoverFeature.js";
import { completionComplexEdit } from "./completionComplexEdit.js";
import { SHOW_CSHARP_LOGS_COMMAND, toastSeverity, type RoslynToast } from "./roslynToast.js";
import { editorConfigCutPathMessage, reportInformationAsHint } from "./diagnosticPresentation.js";

/**
 * Builds the LSP client for the Roslyn server. When `razor` is supplied, the server is launched with
 * the Razor cohost extension so it handles `.razor`/`.cshtml` itself (Stufe 2); otherwise the client
 * is C#-only.
 *
 * The static `documentSelector` is ALWAYS `csharp`-only — even with Razor cohosting. In cohosting the
 * server registers the Razor document capabilities (hover, references CodeLens, definition, …)
 * *dynamically* via `client/registerCapability` for `.razor`/`.cshtml`. Adding `aspnetcorerazor` to
 * the static selector too registers a second set of providers on top of those, so every Razor feature
 * runs twice (duplicate CodeLens/hover). This matches dotnet/vscode-csharp, whose Roslyn client
 * selector is `['csharp']` regardless of cohosting.
 *
 * `onCrash` is invoked when the server process dies on its own. We deliberately answer the framework
 * with `DoNotRestart` and drive the restart from the controller instead: the framework's own restart
 * only re-establishes the connection, and Roslyn would come back up without the `solution/open`
 * handshake — a running server with nothing loaded, i.e. no diagnostics or IntelliSense.
 */
export function createLanguageClient(
  server: ResolvedServer,
  logLevel: string,
  logDir: string,
  outputChannel: vscode.LogOutputChannel,
  razor?: RazorLaunch,
  onCrash?: () => void,
): LanguageClient {
  const launch = buildServerLaunch(server, logLevel, logDir, razor);
  // Roslyn's build host runs design-time builds, which start MSBuild worker nodes of their own —
  // same lifetime problem as our `dotnet build`, so the server inherits the same policy.
  const executable = { command: launch.command, args: launch.args, options: { env: msbuildEnv() } };
  const serverOptions: ServerOptions = { run: executable, debug: executable };
  const documentSelector = [{ language: "csharp" }];
  const clientOptions: LanguageClientOptions = {
    documentSelector,
    uriConverters: { code2Protocol: toProtocolUri, protocol2Code: (value) => vscode.Uri.parse(value) },
    outputChannel,
    progressOnInitialization: true,
    // vscode-languageclient pops window.showErrorMessage for every failed LSP request by default
    // (e.g. Roslyn's known textDocument/diagnostic failure on Razor source-generated docs). Genuine
    // failures already get explicit showErrorMessage calls in languageServerController.ts, so this
    // just silences framework noise while still logging to the output channel.
    revealOutputChannelOn: RevealOutputChannelOn.Never,
    errorHandler: {
      // Transport-level errors: keep going for a few (a single failed write is survivable), then let
      // the client shut the connection down, which lands in `closed` below.
      error: (error, _message, count): ErrorHandlerResult => {
        outputChannel.appendLine(`[C# Language Server] Connection error: ${error.message}`);
        return count !== undefined && count > 3
          ? { action: ErrorAction.Shutdown, handled: true }
          : { action: ErrorAction.Continue, handled: true };
      },
      // The server exited (crash/abort). Never let the framework restart it — see the doc comment.
      closed: (): CloseHandlerResult => {
        onCrash?.();
        return { action: CloseAction.DoNotRestart, handled: true };
      },
    },
    middleware: {
      // Roslyn pulls its options via workspace/configuration using editorconfig-style section names.
      // We answer only the background-analysis scope keys (from our diagnosticsScope setting) and let
      // everything else fall through to the server's own defaults by returning null.
      workspace: {
        configuration: (params) => params.items.map((item) => resolveServerConfig(item.section)),
      },
      // Information as Hint, as Microsoft's client does by default (see diagnosticPresentation.ts).
      provideDiagnostics: async (document, previousResultId, token, next) => {
        const report = await next(document, previousResultId, token);
        presentDiagnostics(report);
        return report;
      },
      provideWorkspaceDiagnostics: async (resultIds, token, resultReporter, next) => {
        const result = await next(resultIds, token, (chunk) => {
          chunk?.items.forEach(presentDiagnostics);
          resultReporter(chunk);
        });
        result?.items.forEach(presentDiagnostics);
        return result;
      },
    },
  };
  const client = new LanguageClient(
    "csharpSolutionExplorer.languageServer",
    "C# Language Server",
    serverOptions,
    clientOptions,
  );
  enableOnAutoInsert(client);
  client.registerFeature(new HoverFeature());
  return client;
}

/**
 * Applies `reportInformationAsHint` to one diagnostic report, in place. A change of the setting
 * restarts the server (activate.ts), which reports everything again.
 */
function presentDiagnostics(report: vsdiag.DocumentDiagnosticReport | null | undefined): void {
  if (report?.kind !== vsdiag.DocumentDiagnosticReportKind.full) {
    return;
  }
  const asHint = vscode.workspace
    .getConfiguration("csharpSolutionExplorer.languageServer")
    .get<boolean>("reportInformationAsHint", true);
  if (asHint) {
    reportInformationAsHint(report.items);
  }
}

/**
 * The two Roslyn option names (editorconfig-style, without the `csharp|`/`visual_basic|` language
 * prefix) that carry the background-analysis scope for analyzer and compiler diagnostics. Both are
 * driven from our single `diagnosticsScope` setting.
 */
const DIAGNOSTICS_SCOPE_OPTIONS = new Set([
  "background_analysis.dotnet_analyzer_diagnostics_scope",
  "background_analysis.dotnet_compiler_diagnostics_scope",
]);

/**
 * Answers one Roslyn `workspace/configuration` item. Returns the configured background-analysis scope
 * for the analyzer/compiler diagnostics options (C# or unprefixed only), and `null` for everything
 * else so the server keeps its own default. Values (`openFiles` | `fullSolution` | `none`) are what
 * Roslyn expects verbatim.
 */
function resolveServerConfig(section: string | undefined): string | null {
  if (!section) {
    return null;
  }
  const pipe = section.indexOf("|");
  if (pipe >= 0) {
    // Language-scoped option: only honour C# (VB/other languages fall through to defaults).
    if (section.slice(0, pipe) !== "csharp") {
      return null;
    }
    section = section.slice(pipe + 1);
  }
  if (!DIAGNOSTICS_SCOPE_OPTIONS.has(section)) {
    return null;
  }
  return vscode.workspace
    .getConfiguration("csharpSolutionExplorer.languageServer")
    .get<string>("diagnosticsScope", "openFiles");
}

/**
 * Registers the client-side commands the Roslyn server points its CodeLens / completion / code-action
 * items at. These are global commands (not tied to a client instance), so register once for the
 * extension's lifetime — NOT per client start, or the second `registerCommand` throws "command already
 * exists". Commands that need to talk to the server pull the *current* client via `getClient` (it is
 * recreated on every restart), so they keep working across restarts and no-op when nothing is running.
 *
 * - `roslyn.client.peekReferences` is what the "N references" CodeLens above a member invokes.
 * - `roslyn.client.nestedCodeAction` backs grouped quick-fixes such as "Suppress or configure issues";
 *   without it VS Code shows "command 'roslyn.client.nestedCodeAction' not found" when the group is
 *   picked. It shows the sub-actions as a QuickPick, then resolves + applies the chosen one.
 * - `roslyn.client.fixAllCodeAction` backs "Fix all occurrences" (also reachable from a nested action).
 * - `roslyn.client.completionComplexEdit` applies completions that change more than the typed word,
 *   e.g. an `override` that adds a `using` (see `completionComplexEdit.ts`).
 * - `dotnet.test.run` backs both the "Run Test" and "Debug Test" CodeLens (see `runTests.ts`).
 *
 * Without a command VS Code shows "command '<id>' not found" on click. Ported (MIT) from vscode-csharp
 * (`serverCommands.ts`, `diagnostics/nestedCodeAction.ts`, `diagnostics/fixAllCodeAction.ts`). Arguments
 * come straight from the server as JSON, so they are plain objects (no vscode prototypes).
 */
export function registerServerCommands(
  getClient: () => LanguageClient | undefined,
  output: vscode.OutputChannel,
): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.commands.registerCommand(
      "roslyn.client.peekReferences",
      async (uriStr: string, position: { line: number; character: number }) => {
        const uri = vscode.Uri.parse(uriStr, true);
        const at = new vscode.Position(position.line, position.character);
        const references = await vscode.commands.executeCommand<vscode.Location[]>(
          "vscode.executeReferenceProvider",
          uri,
          at,
        );
        if (Array.isArray(references)) {
          // Resilient to the document having moved on since the CodeLens was computed.
          await vscode.commands.executeCommand("editor.action.showReferences", uri, at, references);
        }
      },
    ),
    vscode.commands.registerCommand(
      "roslyn.client.completionComplexEdit",
      (textDocument, textEdit, isSnippetString: boolean, newOffset: number) =>
        completionComplexEdit(textDocument, textEdit, isSnippetString, newOffset, output),
    ),
    vscode.commands.registerCommand("roslyn.client.nestedCodeAction", (data: unknown) =>
      runNestedCodeAction(getClient(), data, output),
    ),
    // The Error List's Suppress: applies one sub-action of a nested group (picked by the caller) without
    // a QuickPick; true when an edit was applied.
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.applyNestedCodeAction", (action: NestedAction) =>
      applyNestedCodeAction(getClient(), action, output),
    ),
    vscode.commands.registerCommand("roslyn.client.fixAllCodeAction", (data: unknown) =>
      runFixAllCodeAction(getClient(), data as FixAllData, output),
    ),
    registerRunTestsCommand(getClient),
  );
}

/** The Roslyn-specific `data` blob riding on a code action; only the fields we consume are typed. */
interface FixAllData {
  UniqueIdentifier: string;
  FixAllFlavors?: string[];
}

interface NestedAction {
  title: string;
  data: FixAllData & { CodeActionPath?: string[] };
}

/** LSP `codeAction/resolve`; Roslyn's non-standard fix-all resolve. */
const CODE_ACTION_RESOLVE = "codeAction/resolve";
const CODE_ACTION_RESOLVE_FIX_ALL = "codeAction/resolveFixAll";

/**
 * Handles a "nested" code action group (e.g. "Suppress or configure issues"): lists the sub-actions in
 * a QuickPick, then resolves the chosen one to a WorkspaceEdit and applies it. A sub-action that is
 * itself a fix-all delegates to {@link runFixAllCodeAction}.
 */
async function runNestedCodeAction(
  client: LanguageClient | undefined,
  data: unknown,
  output: vscode.OutputChannel,
): Promise<void> {
  const actions = (data as { NestedCodeActions?: NestedAction[] } | undefined)?.NestedCodeActions;
  if (!client || !actions || actions.length === 0) {
    return;
  }

  const picked = await vscode.window.showQuickPick(
    actions.map((action) => ({ label: nestedActionLabel(action), action })),
    { placeHolder: vscode.l10n.t("Pick a code action"), ignoreFocusOut: true },
  );
  if (!picked) {
    return;
  }

  const action = picked.action;
  if (action.data.FixAllFlavors) {
    await runFixAllCodeAction(client, action.data, output);
    return;
  }

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: vscode.l10n.t("Code Action"), cancellable: true },
    async (_progress, token) => {
      const response = await client.sendRequest<{ edit?: unknown }>(
        CODE_ACTION_RESOLVE,
        { title: action.title, data: action.data },
        token,
      );
      await applyResolvedEdit(client, response.edit, output, "roslyn.client.nestedCodeAction");
    },
  );
}

/** Resolves one sub-action of a nested group and applies its edit; true when an edit was applied. */
async function applyNestedCodeAction(
  client: LanguageClient | undefined,
  action: NestedAction,
  output: vscode.OutputChannel,
): Promise<boolean> {
  if (!client) {
    return false;
  }
  const response = await client.sendRequest<{ edit?: unknown }>(CODE_ACTION_RESOLVE, { title: action.title, data: action.data });
  if (!response.edit) {
    output.appendLine("[errorList.suppress] Server returned a code action with no edit.");
    return false;
  }
  const workspaceEdit = await client.protocol2CodeConverter.asWorkspaceEdit(response.edit as LspWorkspaceEdit);
  return vscode.workspace.applyEdit(workspaceEdit);
}

/**
 * Handles a "Fix all occurrences" action: asks for the fix-all scope (document/project/solution) via a
 * QuickPick, resolves it to a WorkspaceEdit, and applies it.
 */
async function runFixAllCodeAction(
  client: LanguageClient | undefined,
  data: FixAllData | undefined,
  output: vscode.OutputChannel,
): Promise<void> {
  if (!client || !data?.FixAllFlavors) {
    return;
  }

  const scope = await vscode.window.showQuickPick(data.FixAllFlavors, {
    placeHolder: vscode.l10n.t("Pick a fix all scope"),
  });
  if (!scope) {
    return;
  }

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: vscode.l10n.t("Fix All Code Action"), cancellable: true },
    async (_progress, token) => {
      const response = await client.sendRequest<{ edit?: unknown }>(
        CODE_ACTION_RESOLVE_FIX_ALL,
        { title: data.UniqueIdentifier, data, scope },
        token,
      );
      await applyResolvedEdit(client, response.edit, output, "roslyn.client.fixAllCodeAction");
    },
  );
}

/** Builds the QuickPick label for a nested action from its `CodeActionPath` breadcrumb. */
function nestedActionLabel(action: NestedAction): string {
  const path = action.data.CodeActionPath ?? [action.title];
  const label = path.length <= 1 ? path[0] : path.slice(1).join(" -> ");
  return action.data.FixAllFlavors ? `${vscode.l10n.t("Fix All: ")}${label}` : label;
}

/** Converts a resolved LSP edit to a vscode WorkspaceEdit and applies it, logging on failure. */
async function applyResolvedEdit(
  client: LanguageClient,
  edit: unknown,
  output: vscode.OutputChannel,
  source: string,
): Promise<void> {
  if (!edit) {
    output.appendLine(`[${source}] Server returned a code action with no edit.`);
    return;
  }
  const workspaceEdit = await client.protocol2CodeConverter.asWorkspaceEdit(edit as LspWorkspaceEdit);
  if (!(await vscode.workspace.applyEdit(workspaceEdit))) {
    output.appendLine(`[${source}] Failed to apply the code action edit.`);
  }
}

/**
 * Registers handlers for the Roslyn-specific server→client messages. Call once, after the client
 * has started. Method names are specific to the pinned server version; if a name changes the
 * handler simply never fires, which degrades gracefully rather than breaking the session.
 */
export function registerRoslynProtocol(
  client: LanguageClient,
  state: ServerStateStore,
  output: vscode.OutputChannel,
  onProjectsLoaded?: () => void,
): void {
  client.onNotification("workspace/projectInitializationComplete", () => {
    state.update({ phase: "running", activity: undefined });
    onProjectsLoaded?.();
  });

  // Roslyn's own notifications to the user, such as "There were problems loading project X. See log
  // for details." when a project fails to load. Without a handler they are dropped silently, and a
  // solution that loaded none of its projects looks like one with few problems.
  client.onNotification("window/_roslyn_showToast", (params: RoslynToast) => {
    void showRoslynToast(params, output);
  });

  // The server→client half of a "Debug Test" CodeLens run; see runTests.ts.
  registerAttachDebuggerHandler(client, (message) => output.appendLine(message));

  // Older Roslyn versions ask the client to restore projects they can't resolve; current ones restore
  // on their own (`dotnet_enable_automatic_restore`) and never send this. Kept for a `version` or
  // `serverPath` override. Params carry the project file paths (as paths or file: URIs).
  client.onRequest(
    "workspace/_roslyn_projectNeedsRestore",
    async (params: { projectFilePaths?: string[] }) => {
      const paths = params?.projectFilePaths ?? [];
      state.update({ activity: "Restoring packages…" });
      for (const p of paths) {
        try {
          await restore(toFsPath(p));
        } catch {
          // Best-effort: a failed restore must not break the language session.
        }
      }
      state.update({ activity: undefined });
      return null;
    },
  );
}

async function showRoslynToast(toast: RoslynToast, output: vscode.OutputChannel): Promise<void> {
  const severity = toastSeverity(toast.messageType);
  const message = toast.message?.trim();
  if (!severity || !message) {
    return;
  }
  const commands = (toast.commands ?? []).filter((c) => c.title && c.command);
  const show =
    severity === "error"
      ? vscode.window.showErrorMessage
      : severity === "warning"
        ? vscode.window.showWarningMessage
        : vscode.window.showInformationMessage;
  const picked = await show(message, ...commands.map((c) => c.title as string));
  const command = commands.find((c) => c.title === picked);
  if (!command?.command) {
    return;
  }
  if (command.command === SHOW_CSHARP_LOGS_COMMAND) {
    output.show(true);
    return;
  }
  try {
    await vscode.commands.executeCommand(command.command, ...(command.arguments ?? []));
  } catch (err) {
    output.appendLine(`[toast] Command ${command.command} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * The non-standard open handshake: open the active solution (or loose projects) per the `loadMode`
 * setting and tell the server to load it. Roslyn provides no diagnostics/IntelliSense until this is
 * sent. Discovery is scoped to the mode so large repos don't glob for files a mode will never use.
 */
export async function performHandshake(client: LanguageClient, state: ServerStateStore): Promise<void> {
  const config = vscode.workspace.getConfiguration("csharpSolutionExplorer.languageServer");
  const mode = config.get<LoadMode>("loadMode", "auto");

  let solutionPath = "";
  let projects: string[] = [];
  let openProjects: string[] = [];

  if (mode === "openProjects") {
    openProjects = await findOpenProjects();
  } else if (mode === "projects") {
    projects = await findFiles(["**/*.csproj"]);
  } else {
    // auto / solution: the active solution, the same one the Solution Explorer shows. While the
    // user has yet to choose one, load nothing; Open Solution… restarts the server with the choice.
    const resolution = await getActiveSolution().refresh();
    if (resolution.kind === "choose") {
      state.update({ solution: undefined, projects: undefined, awaitingSolution: true, activity: undefined });
      return;
    }
    if (resolution.kind === "active") {
      solutionPath = resolution.solution;
    } else if (mode === "auto") {
      projects = await findFiles(["**/*.csproj"]);
    }
  }

  const action = decideHandshake({ mode, solutions: [], projects, openProjects, solutionPath });
  warnAboutCutPaths(client.outputChannel, action);

  if (action.kind === "solution") {
    state.update({ solution: action.solution, projects: undefined, awaitingSolution: undefined, activity: "Loading solution…" });
    await client.sendNotification("solution/open", { solution: toUri(action.solution) });
  } else if (action.kind === "projects") {
    state.update({ projects: action.projects, solution: undefined, awaitingSolution: undefined, activity: "Loading projects…" });
    await client.sendNotification("project/open", { projects: action.projects.map(toUri) });
  } else {
    // Nothing to open — clear the "initializing" activity so the status doesn't hang.
    state.update({ solution: undefined, projects: undefined, awaitingSolution: undefined, activity: undefined });
  }
}

/** Folders already reported by `warnAboutCutPaths`, so a server restart does not repeat the line. */
const reportedCutPathFolders = new Set<string>();

/**
 * Writes one line per loaded folder whose path holds `#` or `;`, where a known .NET bug leaves some
 * analyzers such as IDE0130 silent (see `editorConfigCutPathMessage`). Only the folders of what is
 * loaded are checked: the solution's, or each loose project's.
 */
function warnAboutCutPaths(output: vscode.OutputChannel, action: HandshakeAction): void {
  const folders =
    action.kind === "solution" ? [path.dirname(action.solution)] : action.kind === "projects" ? action.projects.map((p) => path.dirname(p)) : [];
  for (const folder of new Set(folders)) {
    const message = editorConfigCutPathMessage(folder);
    if (message !== undefined && !reportedCutPathFolders.has(folder)) {
      reportedCutPathFolders.add(folder);
      output.appendLine(message);
    }
  }
}

/**
 * The `.csproj` files owning the currently-open C# editors: each open document is mapped to the
 * nearest ancestor project (longest matching project directory). Used by the `openProjects` mode to
 * load a minimal set; Roslyn still pulls in each project's references.
 */
async function findOpenProjects(): Promise<string[]> {
  const allProjects = await findFiles(["**/*.csproj"]);
  const owning = new Set<string>();
  for (const doc of vscode.workspace.textDocuments) {
    if (doc.uri.scheme !== "file" || !doc.fileName.endsWith(".cs")) {
      continue;
    }
    const project = nearestProject(doc.uri.fsPath, allProjects);
    if (project) {
      owning.add(project);
    }
  }
  return [...owning];
}

/** The project whose directory is the longest ancestor of `file`, if any. */
function nearestProject(file: string, projects: string[]): string | undefined {
  let best: string | undefined;
  let bestLen = -1;
  for (const project of projects) {
    const dir = path.dirname(project) + path.sep;
    if ((file + path.sep).startsWith(dir) && dir.length > bestLen) {
      best = project;
      bestLen = dir.length;
    }
  }
  return best;
}

/** Finds files for the given globs across workspace folders, shallowest path first. */
async function findFiles(globs: string[]): Promise<string[]> {
  const uris = await findWorkspaceFiles(globs);
  return uris
    .map((u) => u.fsPath)
    .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
}

const depth = (p: string): number => p.split(/[\\/]/).length;
const toUri = (fsPath: string): string => vscode.Uri.file(fsPath).toString();
const toFsPath = (p: string): string => (p.startsWith("file:") ? vscode.Uri.parse(p).fsPath : p);
