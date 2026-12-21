// The Error List: Visual Studio's Error List as a tab in VS Code's panel, next to Problems, Output
// and Terminal. A table of errors, warnings and messages with Code (linked to its help page),
// Description, Project, File and Line; Visual Studio's scope (Entire Solution, Open Documents,
// Current Project, Current Document) and source (Build + IntelliSense, Build Only, IntelliSense
// Only); sort, search, column filters; Copy, Show Error Help and Suppress on a row.
//
// The idea of an Error List of its own came from Shinobi .NET Studio (hempe/vscode-dot-studio); this
// is written anew on the extension's own data: the build's entries (buildProblems.ts) and the
// language server's, and the projects of the Solution Explorer's problem markers.
//
// This side reads and acts; the webview (media/errorList/main.js) filters, sorts and draws.

import * as path from "node:path";
import * as vscode from "vscode";
import { buildPanelHtml } from "../shared/webviewHtml.js";
import { isBuildDiagnostic, lastBuildProblems } from "../solutionExplorer/buildProblems/buildProblems.js";
import { watchChangedFiles } from "./changedFiles.js";
import { CopyColumn, copyText, countEntries, defaultOrder, EntrySource, ErrorListEntry, RawProblem, toEntries } from "./errorListEntries.js";
import { quickFix, quickFixesFor } from "./quickFix.js";
import { RuleSeverity, setSeverity, suppress } from "./suppress.js";
import { count, timed } from "../shared/perfStats.js";

export const ERROR_LIST_VIEW_ID = "csharpSolutionExplorer.errorList";
/** Diagnostics arrive in bursts (a build, a full-solution analysis): redraw once per burst. */
const REFRESH_DELAY_MS = 200;
const SOURCE_STATE_KEY = "csharpSolutionExplorer.errorList.source";

type Incoming =
  | { type: "ready" }
  | { type: "source"; source: EntrySource }
  | { type: "open"; id: string; preview: boolean }
  | { type: "help"; id: string }
  | { type: "copy"; ids: string[] }
  | { type: "selection"; ids: string[] }
  | { type: "columns"; columns: CopyColumn[] };

/** The right-clicked row, as VS Code passes a webview's `data-vscode-context` to a menu command. */
interface RowContext {
  entryId?: string;
}

export class ErrorListView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private entries: ErrorListEntry[] = [];
  private byId = new Map<string, ErrorListEntry>();
  private selection: string[] = [];
  /** The columns the table shows, in order: what Copy copies, as in Visual Studio. */
  private columns: CopyColumn[] = ["severity", "code", "description", "project", "file", "line"];
  private changedFiles: string[] = [];
  private source: EntrySource;
  private refreshTimer: NodeJS.Timeout | undefined;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly projectOf: (fsPath: string) => string | undefined,
    onDidChangeProjects: vscode.Event<void>,
  ) {
    this.source = context.workspaceState.get<EntrySource>(SOURCE_STATE_KEY, "all");
    this.subscriptions.push(
      vscode.languages.onDidChangeDiagnostics(() => this.scheduleRefresh()),
      onDidChangeProjects(() => this.scheduleRefresh()),
      vscode.window.onDidChangeActiveTextEditor(() => this.postScope()),
      vscode.window.tabGroups.onDidChangeTabs(() => this.postScope()),
      watchChangedFiles((uris) => {
        this.changedFiles = uris;
        this.postScope();
      }),
    );
    this.refresh();
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "media")],
    };
    view.webview.html = buildPanelHtml({
      webview: view.webview,
      extensionUri: this.context.extensionUri,
      title: "Error List",
      styles: ["errorList/main.css"],
      scripts: ["shared/dom.js", "errorList/main.js"],
    });
    view.webview.onDidReceiveMessage((message: Incoming) => this.handle(message), null, this.subscriptions);
    view.onDidDispose(() => (this.view = undefined), null, this.subscriptions);
    this.updateBadge();
  }

  /** Shows the Error List, as Visual Studio does when a build fails. */
  async show(preserveFocus = true): Promise<void> {
    await vscode.commands.executeCommand(`${ERROR_LIST_VIEW_ID}.focus`, { preserveFocus });
  }

  /** The rows of the current source, for the integration tests. */
  snapshot(): ErrorListEntry[] {
    return this.entries;
  }

  async copy(row?: RowContext): Promise<void> {
    const entries = this.targets(row);
    if (entries.length > 0) {
      await vscode.env.clipboard.writeText(copyText(entries, this.columns));
    }
  }

  async quickFixFor(entryId: string, title?: string): Promise<string[]> {
    const entry = this.targets({ entryId })[0];
    if (!entry) {
      return [];
    }
    if (title === undefined) {
      return (await quickFixesFor(entry)).map((fix) => fix.title);
    }
    await quickFix(entry, () => title);
    return [title];
  }

  async quickFix(row?: RowContext): Promise<void> {
    const entry = this.targets(row)[0];
    if (entry) {
      await quickFix(entry);
    }
  }

  /** Visual Studio's next/previous error: the row after (or before) the selected one, opened in the editor. */
  async step(delta: 1 | -1): Promise<void> {
    if (!this.view) {
      // The webview knows the order the user sees; open the list first so it can answer.
      await this.show();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    void this.view?.webview.postMessage({ type: "step", delta });
  }


  async showHelp(row?: RowContext): Promise<void> {
    const entry = this.targets(row)[0];
    if (entry?.helpUrl) {
      await vscode.env.openExternal(vscode.Uri.parse(entry.helpUrl));
    } else if (entry) {
      void vscode.window.showInformationMessage(`No help page is known for ${entry.code || "this entry"}.`);
    }
  }

  async goTo(row?: RowContext): Promise<void> {
    const entry = this.targets(row)[0];
    if (entry) {
      await this.open(entry, false);
    }
  }

  async suppress(where: "source" | "file", row?: RowContext): Promise<void> {
    const entries = this.targets(row).filter((entry) => entry.canSuppress);
    if (entries.length === 0) {
      void vscode.window.showInformationMessage("Only warnings and messages with a code in a C# file can be suppressed.");
      return;
    }
    for (const entry of entries) {
      await suppress(entry, where);
    }
  }

  async setSeverity(severity: RuleSeverity, row?: RowContext): Promise<void> {
    const entries = this.targets(row).filter((entry) => entry.canSuppress);
    // One rule at a time: the severity is per rule, so the first of each code is enough.
    const byCode = new Map(entries.map((entry) => [entry.code, entry]));
    for (const entry of byCode.values()) {
      await setSeverity(entry, severity);
    }
  }

  /** The right-clicked row and, when it is part of the selection, the rest of the selection too. */
  private targets(row?: RowContext): ErrorListEntry[] {
    const ids = row?.entryId && !this.selection.includes(row.entryId) ? [row.entryId] : this.selection;
    return ids.map((id) => this.byId.get(id)).filter((entry): entry is ErrorListEntry => entry !== undefined);
  }

  private handle(message: Incoming): void {
    switch (message.type) {
      case "ready":
        this.post();
        this.postScope();
        break;
      case "source":
        this.source = message.source;
        void this.context.workspaceState.update(SOURCE_STATE_KEY, message.source);
        this.refresh();
        break;
      case "open": {
        const entry = this.byId.get(message.id);
        if (entry) {
          void this.open(entry, message.preview);
        }
        break;
      }
      case "help":
        void this.showHelp({ entryId: message.id });
        break;
      case "copy":
        this.selection = message.ids;
        void this.copy();
        break;
      case "selection":
        this.selection = message.ids;
        break;
      case "columns":
        // What Copy copies: the visible columns, as in Visual Studio.
        this.columns = message.columns;
        break;
    }
  }

  private async open(entry: ErrorListEntry, preview: boolean): Promise<void> {
    const position = new vscode.Position(entry.line - 1, entry.column - 1);
    await vscode.window.showTextDocument(vscode.Uri.parse(entry.uri), {
      selection: new vscode.Range(position, position),
      preview,
      preserveFocus: preview,
    });
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => this.refresh(), REFRESH_DELAY_MS);
  }

  private refresh(): void {
    this.refreshTimer = undefined;
    if (!this.view?.visible) {
      count("Error List: refresh while not visible");
    }
    timed("Error List: refresh (read, build, sort entries)", () => {
      this.entries = toEntries(this.read(), this.projectOf).sort(defaultOrder);
      this.byId = new Map(this.entries.map((entry) => [entry.id, entry]));
    });
    this.updateBadge();
    timed("Error List: post entries to the webview", () => this.post());
  }

  /** The diagnostics of the chosen source, as Visual Studio's Build + IntelliSense / Build Only / IntelliSense Only. */
  private read(): RawProblem[] {
    const problems: RawProblem[] = [];
    // A file's URI text and folder once per file, not per diagnostic: a file can have hundreds.
    const files = new Map<vscode.Uri, { uri: string; fsPath: string; folder: string }>();
    const add = (uri: vscode.Uri, diagnostic: vscode.Diagnostic, fromBuild: boolean): void => {
      const code = diagnostic.code;
      let file = files.get(uri);
      if (!file) {
        file = { uri: uri.toString(), fsPath: uri.fsPath, folder: folderOf(uri) };
        files.set(uri, file);
      }
      problems.push({
        uri: file.uri,
        fsPath: file.fsPath,
        severity: diagnostic.severity,
        code: typeof code === "object" ? String(code.value) : code === undefined ? undefined : String(code),
        codeHref: typeof code === "object" ? code.target.toString() : undefined,
        message: diagnostic.message,
        line: diagnostic.range.start.line,
        character: diagnostic.range.start.character,
        fromBuild,
        tool: diagnostic.source,
        folder: file.folder,
      });
    };
    if (this.source === "build") {
      for (const { uri, diagnostic } of lastBuildProblems()) {
        add(uri, diagnostic, true);
      }
      return problems;
    }
    for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
      if (uri.scheme !== "file") {
        continue;
      }
      for (const diagnostic of diagnostics) {
        const fromBuild = isBuildDiagnostic(diagnostic);
        if (this.source === "all" || !fromBuild) {
          add(uri, diagnostic, fromBuild);
        }
      }
    }
    return problems;
  }

  private updateBadge(): void {
    if (!this.view) {
      return;
    }
    const { errors } = countEntries(this.entries);
    this.view.badge = errors > 0 ? { value: errors, tooltip: `${errors} ${errors === 1 ? "error" : "errors"}` } : undefined;
  }

  private post(): void {
    void this.view?.webview.postMessage({ type: "entries", entries: this.entries, source: this.source });
  }

  /** What the scopes Open Documents, Current Project and Current Document need to know. */
  private postScope(): void {
    if (!this.view) {
      return;
    }
    const active = vscode.window.activeTextEditor?.document.uri;
    const openFiles = vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .map((tab) => (tab.input instanceof vscode.TabInputText ? tab.input.uri : undefined))
      .filter((uri): uri is vscode.Uri => uri?.scheme === "file")
      .map((uri) => uri.toString());
    const activeFsPath = active?.scheme === "file" ? active.fsPath : undefined;
    void this.view.webview.postMessage({
      type: "scope",
      activeFile: active?.scheme === "file" ? active.toString() : undefined,
      activeFileName: activeFsPath ? path.basename(activeFsPath) : undefined,
      activeProject: activeFsPath ? this.projectOf(activeFsPath) : undefined,
      openFiles,
      changedFiles: this.changedFiles,
    });
  }

  dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }
}

/** The file's folder relative to the workspace, empty for a file at its root. */
function folderOf(uri: vscode.Uri): string {
  const folder = path.dirname(vscode.workspace.asRelativePath(uri, false));
  return folder === "." ? "" : folder;
}

let current: ErrorListView | undefined;

/** Shows the Error List after a failed build, as Visual Studio does; VS Code's Problems if it is not registered. */
export function showErrorListOrProblems(): void {
  if (current) {
    void current.show();
  } else {
    void vscode.commands.executeCommand("workbench.actions.view.problems");
  }
}

export function registerErrorList(
  context: vscode.ExtensionContext,
  projectOf: (fsPath: string) => string | undefined,
  onDidChangeProjects: vscode.Event<void>,
): vscode.Disposable {
  const view = new ErrorListView(context, projectOf, onDidChangeProjects);
  current = view;
  const command = (id: string, run: (row?: RowContext) => unknown): vscode.Disposable =>
    vscode.commands.registerCommand(`csharpSolutionExplorer.errorList.${id}`, run);
  return vscode.Disposable.from(
    view,
    vscode.window.registerWebviewViewProvider(ERROR_LIST_VIEW_ID, view),
    vscode.commands.registerCommand("csharpSolutionExplorer.errorList.show", () => view.show(false)),
    command("copy", (row) => view.copy(row)),
    command("showHelp", (row) => view.showHelp(row)),
    command("goTo", (row) => view.goTo(row)),
    command("quickFix", (row) => view.quickFix(row)),
    vscode.commands.registerCommand("csharpSolutionExplorer.errorList.next", () => view.step(1)),
    vscode.commands.registerCommand("csharpSolutionExplorer.errorList.previous", () => view.step(-1)),
    command("suppressInSource", (row) => view.suppress("source", row)),
    command("suppressInFile", (row) => view.suppress("file", row)),
    ...(["None", "Silent", "Suggestion", "Warning", "Error"] as const).map((severity) =>
      command(`setSeverity${severity}`, (row) => view.setSeverity(severity, row)),
    ),
    // Read-only view of the rows for the integration tests (hidden from the palette).
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.errorList", () => view.snapshot()),
    // For the integration tests: the titles of an entry's quick fixes, or applies the one titled `title`.
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.errorListQuickFix", (entryId: string, title?: string) =>
      view.quickFixFor(entryId, title),
    ),
    { dispose: () => (current = current === view ? undefined : current) },
  );
}
