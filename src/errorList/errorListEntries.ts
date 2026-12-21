// The Error List's rows, as in Visual Studio's Error List: severity, code (linked to its help page),
// description, project, file and line, and the columns one can add: category, tool, column, path. Kept free of `vscode` so it can be unit-tested; the view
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
  /** The diagnostic's `source` (the language server, a linter), when it names one. */
  tool?: string;
  /** The file's folder relative to the workspace, as Visual Studio's Path column. */
  folder: string;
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
  /** The rule's category (Design, Performance, Style, …), from the code's family and number. */
  category: string;
  /** What reported it: MSBuild for a build entry, otherwise the diagnostic's source. */
  tool: string;
  /** The file's folder relative to the workspace. */
  path: string;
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

/**
 * The category of a rule, as Visual Studio's Category column shows it. VS Code's diagnostics do not
 * carry the rule's own category, so it is taken from the code: the .NET analyzers' (CA) categories
 * by their number ranges (learn.microsoft.com/dotnet/fundamentals/code-analysis/categories), Style
 * for the code-style rules (IDE), and the tool for the rest. Empty when the code tells nothing.
 */
export function category(code: string): string {
  const match = /^([A-Za-z]+)(\d+)$/.exec(code.trim());
  if (!match) {
    return "";
  }
  const prefix = match[1].toUpperCase();
  const n = Number(match[2]);
  switch (prefix) {
    case "CS":
    case "BC":
      return "Compiler";
    case "IDE":
      return n >= 1000 && n < 2000 ? "Naming" : "Style";
    case "NU":
      return "NuGet";
    case "MSB":
      return "MSBuild";
    case "NETSDK":
      return "SDK";
    case "RZ":
      return "Razor";
    case "CA":
      break;
    default:
      return "";
  }
  // The upper end of each category's range, in order.
  const ranges: [number, string][] = [
    [1100, "Design"],
    [1300, "Documentation"],
    [1400, "Globalization"],
    [1500, "Interoperability"],
    [1700, "Maintainability"],
    [1800, "Naming"],
    [1900, "Performance"],
    [2100, "Reliability"],
    [2200, "Security"],
    [2300, "Usage"],
  ];
  const range = ranges.find(([end]) => n < end);
  if (range) {
    return range[1];
  }
  return n >= 3000 && n < 6000 ? "Security" : "";
}

/**
 * A short, stable name for a problem's key: two 32-bit FNV-1a hashes, so an id is 13 characters
 * instead of the key's path and message, which the list sends to its webview tens of thousands of
 * times.
 */
export function shortId(key: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(36).padStart(7, "0") + (b >>> 0).toString(36).padStart(7, "0");
}

/**
 * Builds the rows; `projectOf` names the project a file belongs to (empty outside every project).
 * What depends only on the file (project, name) or only on the code (help page, category) is worked
 * out once per file and per code: a large repository has tens of thousands of entries in far fewer
 * files.
 */
export function toEntries(problems: RawProblem[], projectOf: (fsPath: string) => string | undefined): ErrorListEntry[] {
  // An id names the problem, not its place in the list, so the selection stays on it when the list
  // refreshes; the same problem twice (rare) counts up.
  const seen = new Map<string, number>();
  /** The key each id was given to, so two keys with the same hash still get different ids. */
  const keyOfId = new Map<string, string>();
  const files = new Map<string, { project: string; file: string; isCSharp: boolean }>();
  const codes = new Map<string, { helpUrl?: string; category: string }>();
  return problems.map((problem) => {
    const severity = toSeverity(problem.severity);
    const code = problem.code ?? "";
    let file = files.get(problem.fsPath);
    if (!file) {
      file = {
        project: projectOf(problem.fsPath) ?? "",
        file: path.basename(problem.fsPath),
        isCSharp: problem.fsPath.toLowerCase().endsWith(".cs"),
      };
      files.set(problem.fsPath, file);
    }
    const codeKey = `${code}\u0000${problem.codeHref ?? ""}`;
    let rule = codes.get(codeKey);
    if (!rule) {
      rule = { helpUrl: code ? helpUrl(code, problem.codeHref) : undefined, category: code ? category(code) : "" };
      codes.set(codeKey, rule);
    }
    const key = [problem.uri, problem.line, problem.character, code, problem.severity, problem.fromBuild ? "b" : "l", problem.message].join("\u0000");
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    let id = shortId(count === 0 ? key : `${key}\u0000${count}`);
    for (let n = 1; keyOfId.has(id) && keyOfId.get(id) !== key; n++) {
      id = shortId(`${key}\u0000${count}\u0000${n}`);
    }
    keyOfId.set(id, key);
    return {
      id,
      severity,
      code,
      helpUrl: rule.helpUrl,
      description: problem.message,
      project: file.project,
      file: file.file,
      fsPath: problem.fsPath,
      uri: problem.uri,
      line: problem.line + 1,
      column: problem.character + 1,
      category: rule.category,
      tool: problem.fromBuild ? "MSBuild" : (problem.tool ?? ""),
      path: problem.folder,
      fromBuild: problem.fromBuild,
      canSuppress: severity !== "error" && code !== "" && file.isCSharp,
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

/**
 * The entries of many files in `defaultOrder`, without sorting them all: the files are sorted by
 * project, name and path, each file's entries by line and column (in place), and the severities
 * laid out one after the other. Each group must hold the entries of one file; the list keeps them
 * per file so that a change to one file rebuilds only that file's group.
 */
export function inDefaultOrder(files: Iterable<ErrorListEntry[]>): ErrorListEntry[] {
  const groups: ErrorListEntry[][] = [];
  let total = 0;
  for (const group of files) {
    if (group.length > 0) {
      group.sort((a, b) => a.line - b.line || a.column - b.column);
      groups.push(group);
      total += group.length;
    }
  }
  groups.sort(
    ([a], [b]) => a.project.localeCompare(b.project) || a.file.localeCompare(b.file) || a.fsPath.localeCompare(b.fsPath),
  );
  const ordered: ErrorListEntry[] = new Array<ErrorListEntry>(total);
  let next = 0;
  for (const severity of ["error", "warning", "message"] as const) {
    for (const group of groups) {
      for (const entry of group) {
        if (entry.severity === severity) {
          ordered[next++] = entry;
        }
      }
    }
  }
  return ordered;
}

/**
 * Entries as the list sends them to its webview, unpacked there by media/errorList/packedEntries.js.
 * A file's paths and project, a rule's help page and category and a tool's name are sent once and
 * named by their index; `rows` holds `PACKED_STRIDE` values per entry: id, file, rule, tool,
 * severity (0 error, 1 warning, 2 message), line, column, description, flags (1 from the build,
 * 2 can be suppressed).
 */
export interface PackedEntries {
  /** uri, fsPath, file, project, path */
  files: string[][];
  /** code, helpUrl (null without one), category */
  rules: (string | null)[][];
  tools: string[];
  rows: (string | number)[];
}

export const PACKED_STRIDE = 9;

export function packEntries(entries: readonly ErrorListEntry[]): PackedEntries {
  const files: string[][] = [];
  const rules: (string | null)[][] = [];
  const tools: string[] = [];
  const fileIndex = new Map<string, number>();
  const ruleIndex = new Map<string, number>();
  const toolIndex = new Map<string, number>();
  const rows: (string | number)[] = new Array<string | number>(entries.length * PACKED_STRIDE);
  const severity = { error: 0, warning: 1, message: 2 } as const;
  let r = 0;
  for (const entry of entries) {
    // The file's project is part of its key: the same file never has two, but a packed file must
    // give back exactly what the entry held.
    const fileKey = `${entry.uri}\u0000${entry.project}\u0000${entry.path}`;
    let file = fileIndex.get(fileKey);
    if (file === undefined) {
      file = files.push([entry.uri, entry.fsPath, entry.file, entry.project, entry.path]) - 1;
      fileIndex.set(fileKey, file);
    }
    const ruleKey = `${entry.code}\u0000${entry.helpUrl ?? ""}\u0000${entry.category}`;
    let rule = ruleIndex.get(ruleKey);
    if (rule === undefined) {
      rule = rules.push([entry.code, entry.helpUrl ?? null, entry.category]) - 1;
      ruleIndex.set(ruleKey, rule);
    }
    let tool = toolIndex.get(entry.tool);
    if (tool === undefined) {
      tool = tools.push(entry.tool) - 1;
      toolIndex.set(entry.tool, tool);
    }
    rows[r++] = entry.id;
    rows[r++] = file;
    rows[r++] = rule;
    rows[r++] = tool;
    rows[r++] = severity[entry.severity];
    rows[r++] = entry.line;
    rows[r++] = entry.column;
    rows[r++] = entry.description;
    rows[r++] = (entry.fromBuild ? 1 : 0) | (entry.canSuppress ? 2 : 0);
  }
  return { files, rules, tools, rows };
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

/** The columns a copy can hold, with their headers, as Visual Studio names them. */
export const COPY_COLUMNS = {
  severity: "Severity",
  code: "Code",
  description: "Description",
  project: "Project",
  file: "File",
  line: "Line",
  column: "Column",
  category: "Category",
  tool: "Tool",
  path: "Path",
} as const;
export type CopyColumn = keyof typeof COPY_COLUMNS;

/** Rows as Visual Studio copies them: the visible columns separated by tabs, under a header row. */
export function copyText(
  entries: ErrorListEntry[],
  columns: CopyColumn[] = ["severity", "code", "description", "project", "file", "line"],
): string {
  const severityName = { error: "Error", warning: "Warning", message: "Message" } as const;
  const cell = (entry: ErrorListEntry, column: CopyColumn): string =>
    column === "severity" ? severityName[entry.severity] : String(entry[column]);
  const header = columns.map((column) => COPY_COLUMNS[column]).join("\t");
  return [header, ...entries.map((entry) => columns.map((column) => cell(entry, column)).join("\t"))].join("\n");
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
