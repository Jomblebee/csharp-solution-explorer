// The Error List's rows, as in Visual Studio's Error List: severity, code (linked to its help page),
// description, project, file and line. Kept free of `vscode` so it can be unit-tested; the view
// (errorListView.ts) turns VS Code's diagnostics into `RawProblem`s.

import * as path from "node:path";

export type Severity = "error" | "warning" | "message";

/** Where the entries come from, as Visual Studio's source drop-down. */
export type EntrySource = "all" | "build" | "live";

/** A diagnostic as the view reads it from VS Code. */
export interface RawProblem {
  uri: string;
  fsPath: string;
  /** VS Code's DiagnosticSeverity: 0 error, 1 warning, 2 information, 3 hint. */
  severity: number;
  code?: string;
  /** The diagnostic's own documentation link (`code.target`), when it has one. */
  codeHref?: string;
  message: string;
  /** Zero-based, as in VS Code. */
  line: number;
  character: number;
  fromBuild: boolean;
}

export interface ErrorListEntry {
  id: string;
  severity: Severity;
  code: string;
  helpUrl?: string;
  description: string;
  project: string;
  file: string;
  fsPath: string;
  uri: string;
  /** One-based, as Visual Studio shows them. */
  line: number;
  column: number;
  fromBuild: boolean;
  /** Whether "Suppress" applies: warnings and messages with a code in a C# file, never errors. */
  canSuppress: boolean;
}

export function toSeverity(vscodeSeverity: number): Severity {
  return vscodeSeverity === 0 ? "error" : vscodeSeverity === 1 ? "warning" : "message";
}

/**
 * The help page of a diagnostic code. The diagnostic's own link wins (Roslyn sends one for most
 * analyzer rules); otherwise the known families are linked as Visual Studio links them.
 */
export function helpUrl(code: string, own?: string): string | undefined {
  if (own && /^https?:\/\//i.test(own)) {
    return own;
  }
  const match = /^([A-Za-z]+)(\d+)$/.exec(code.trim());
  if (!match) {
    return undefined;
  }
  const [, prefix, number] = match;
  const id = `${prefix.toLowerCase()}${number}`;
  switch (prefix.toUpperCase()) {
    case "CS":
    case "BC":
      // Visual Studio's own help link for compiler diagnostics: it forwards to the page on Microsoft Learn.
      return `https://msdn.microsoft.com/query/roslyn.query?appId=roslyn&k=k(${prefix.toUpperCase()}${number})`;
    case "CA":
      return `https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/${id}`;
    case "IDE":
      return `https://learn.microsoft.com/dotnet/fundamentals/code-analysis/style-rules/${id}`;
    case "NETSDK":
      return `https://learn.microsoft.com/dotnet/core/tools/sdk-errors/${id}`;
    case "NU":
      return `https://learn.microsoft.com/nuget/reference/errors-and-warnings/${id}`;
    case "MSB":
      return `https://learn.microsoft.com/visualstudio/msbuild/errors/${id}`;
    default:
      return undefined;
  }
}

/** Builds the rows; `projectOf` names the project a file belongs to (empty outside every project). */
export function toEntries(problems: RawProblem[], projectOf: (fsPath: string) => string | undefined): ErrorListEntry[] {
  return problems.map((problem, index) => {
    const severity = toSeverity(problem.severity);
    const code = problem.code ?? "";
    return {
      id: String(index),
      severity,
      code,
      helpUrl: code ? helpUrl(code, problem.codeHref) : undefined,
      description: problem.message,
      project: projectOf(problem.fsPath) ?? "",
      file: path.basename(problem.fsPath),
      fsPath: problem.fsPath,
      uri: problem.uri,
      line: problem.line + 1,
      column: problem.character + 1,
      fromBuild: problem.fromBuild,
      canSuppress: severity !== "error" && code !== "" && problem.fsPath.toLowerCase().endsWith(".cs"),
    };
  });
}

/**
 * Visual Studio's default order: errors first, then warnings, then messages; within them by project,
 * file and line.
 */
export function defaultOrder(a: ErrorListEntry, b: ErrorListEntry): number {
  const rank = { error: 0, warning: 1, message: 2 } as const;
  return (
    rank[a.severity] - rank[b.severity] ||
    a.project.localeCompare(b.project) ||
    a.file.localeCompare(b.file) ||
    a.fsPath.localeCompare(b.fsPath) ||
    a.line - b.line ||
    a.column - b.column
  );
}

export interface EntryCounts {
  errors: number;
  warnings: number;
  messages: number;
}

export function countEntries(entries: ErrorListEntry[]): EntryCounts {
  const counts = { errors: 0, warnings: 0, messages: 0 };
  for (const entry of entries) {
    if (entry.severity === "error") {
      counts.errors++;
    } else if (entry.severity === "warning") {
      counts.warnings++;
    } else {
      counts.messages++;
    }
  }
  return counts;
}

/** A row as Visual Studio copies it: the visible columns separated by tabs. */
export function copyText(entries: ErrorListEntry[]): string {
  const header = ["Severity", "Code", "Description", "Project", "File", "Line"].join("\t");
  const severityName = { error: "Error", warning: "Warning", message: "Message" } as const;
  const rows = entries.map((entry) =>
    [severityName[entry.severity], entry.code, entry.description, entry.project, entry.file, String(entry.line)].join("\t"),
  );
  return [header, ...rows].join("\n");
}

/**
 * The two lines Visual Studio's "Suppress > In Source" puts around a line: `#pragma warning disable
 * CODE` above and `#pragma warning restore CODE` below, at the start of the line, as the language
 * server writes them too. Used when the server offers no suppression of its own (an entry of a file
 * it has not loaded yet, or Microsoft's C# extension serving the files).
 */
export function pragmaLines(code: string): { disable: string; restore: string } {
  return { disable: `#pragma warning disable ${code}`, restore: `#pragma warning restore ${code}` };
}
