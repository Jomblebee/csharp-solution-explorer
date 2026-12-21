// The Problems panel as Visual Studio's Error List: every build the extension runs (the tree's
// Build/Rebuild/Test, F5, test runs) replaces the build's errors and warnings shown there.
import * as vscode from "vscode";
import { count, timed } from "../../shared/perfStats.js";
import { BuildDiagnostic, collectMsbuildDiagnostics } from "./msbuildDiagnostics.js";
import { codeText, isReportedLive, ProblemKey } from "./duplicateDiagnostics.js";

const SETTING_SECTION = "csharpSolutionExplorer.build";
const SETTING_KEY = "showProblems";

/** Marks our own entries, so they are never mistaken for the language server's. */
const BUILD_SOURCE = "build";

let collection: vscode.DiagnosticCollection | undefined;
/**
 * The last build's problems per file that the language server has not (yet) reported itself. The
 * collection shows exactly these; an entry the server reports too is dropped for good, so it does
 * not come back when the server's own entry later goes away.
 */
const pendingByUri = new Map<string, { uri: vscode.Uri; diagnostics: vscode.Diagnostic[] }>();
/** Every problem of the last build, also those the language server reports too (the Error List's "Build Only"). */
let lastBuild: { uri: vscode.Uri; diagnostic: vscode.Diagnostic }[] = [];

export interface BuildProblemCounts {
  errors: number;
  warnings: number;
}

function isEnabled(): boolean {
  return vscode.workspace.getConfiguration(SETTING_SECTION).get<boolean>(SETTING_KEY, true);
}

export function initBuildProblems(context: vscode.ExtensionContext): void {
  collection = vscode.languages.createDiagnosticCollection("dotnet build");
  context.subscriptions.push(
    collection,
    // A build problem describes the file as it was built. Once the file is edited the language server's
    // live diagnostics are the current truth, so the stale build entry for that file goes away.
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length > 0 && pendingByUri.delete(event.document.uri.toString())) {
        collection?.delete(event.document.uri);
      }
    }),
    // The language server analyses after the build too (full-solution analysis runs in the
    // background), so a problem it reports later still removes the build's copy.
    vscode.languages.onDidChangeDiagnostics((event) => {
      for (const uri of event.uris) {
        if (pendingByUri.has(uri.toString())) {
          publish(uri.toString());
        }
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(`${SETTING_SECTION}.${SETTING_KEY}`) && !isEnabled()) {
        pendingByUri.clear();
        lastBuild = [];
        collection?.clear();
      }
    }),
  );
}

/** Replaces the build problems with the ones in `output`, and returns how many there are. */
export function reportBuildProblems(output: string): BuildProblemCounts {
  return timed("Build: report problems", () => reportBuildProblemsNow(output));
}

function reportBuildProblemsNow(output: string): BuildProblemCounts {
  const diagnostics = collectMsbuildDiagnostics(output);
  const counts = {
    errors: diagnostics.filter((d) => d.severity === "error").length,
    warnings: diagnostics.filter((d) => d.severity === "warning").length,
  };
  if (!collection || !isEnabled()) {
    return counts;
  }
  pendingByUri.clear();
  collection.clear();
  lastBuild = [];
  for (const d of diagnostics) {
    const uri = vscode.Uri.file(d.file);
    const entry = pendingByUri.get(uri.toString()) ?? { uri, diagnostics: [] };
    const diagnostic = toVscodeDiagnostic(d);
    lastBuild.push({ uri, diagnostic });
    entry.diagnostics.push(diagnostic);
    pendingByUri.set(uri.toString(), entry);
  }
  for (const key of [...pendingByUri.keys()]) {
    publish(key);
  }
  return counts;
}

/**
 * Shows a file's build problems minus those the language server reports itself. Only writes when
 * something changed: writing fires onDidChangeDiagnostics, which calls this again.
 */
function publish(key: string): void {
  count("Build: publish a file's problems");
  const entry = pendingByUri.get(key);
  if (!entry || !collection) {
    return;
  }
  const live: ProblemKey[] = vscode.languages
    .getDiagnostics(entry.uri)
    .filter((d) => d.source !== BUILD_SOURCE)
    .map((d) => ({ line: d.range.start.line, code: codeText(d.code), message: d.message }));
  const remaining = entry.diagnostics.filter((d) => !isReportedLive(toKey(d), live));
  const shown = collection.get(entry.uri) ?? [];
  if (remaining.length === entry.diagnostics.length && shown.length === remaining.length) {
    return;
  }
  if (remaining.length === 0) {
    pendingByUri.delete(key);
    collection.delete(entry.uri);
    return;
  }
  entry.diagnostics = remaining;
  collection.set(entry.uri, remaining);
}

function toKey(d: vscode.Diagnostic): ProblemKey {
  return { line: d.range.start.line, code: codeText(d.code), message: d.message };
}

/** Every problem of the last build, also those the language server reports as well. */
export function lastBuildProblems(): readonly { uri: vscode.Uri; diagnostic: vscode.Diagnostic }[] {
  return lastBuild;
}

/** Whether a diagnostic is one of the build's own entries (not the language server's). */
export function isBuildDiagnostic(diagnostic: vscode.Diagnostic): boolean {
  return diagnostic.source === BUILD_SOURCE;
}

/** Whether the Problems panel is where build errors end up (so messages can point there). */
export function buildProblemsEnabled(): boolean {
  return collection !== undefined && isEnabled();
}

function toVscodeDiagnostic(d: BuildDiagnostic): vscode.Diagnostic {
  const range =
    d.line === 0
      ? new vscode.Range(0, 0, 0, 0)
      : new vscode.Range(d.line - 1, Math.max(0, d.column - 1), d.endLine - 1, Math.max(0, d.endColumn - 1));
  const diagnostic = new vscode.Diagnostic(
    range,
    d.message,
    d.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
  );
  diagnostic.source = BUILD_SOURCE;
  if (d.code) {
    diagnostic.code = d.code;
  }
  return diagnostic;
}

/** "2 errors, 1 warning" — for the build terminal's last line and notifications. */
export function describeCounts(counts: BuildProblemCounts): string {
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${plural(counts.errors, "error")}, ${plural(counts.warnings, "warning")}`;
}
