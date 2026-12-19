// Parses MSBuild's canonical error/warning lines out of `dotnet build` / `test` / `restore` output, so
// they can be shown in the Problems panel like Visual Studio's Error List. Free of `vscode` imports so
// the parsing rules are unit-testable without an extension host.
//
// The canonical format (the category word is never localized, also not under a German SDK):
//   /src/App/Program.cs(12,5): error CS1002: ; expected [/src/App/App.csproj]
//   Program.cs(12,5,12,9): warning CS0168: The variable 'x' is declared but never used [/src/App/App.csproj]
//   /src/App/App.csproj : error NU1101: Unable to find package Foo. [/src/App/App.csproj]
//   CSC : error CS5001: Program does not contain a static 'Main' method [/src/App/App.csproj]
import * as path from "node:path";

export type BuildDiagnosticSeverity = "error" | "warning";

export interface BuildDiagnostic {
  /** Absolute path of the file the problem is in (the project file for tool-level problems). */
  file: string;
  /** 1-based; 0 when the line has no position (the problem then sits at the top of the file). */
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  severity: BuildDiagnosticSeverity;
  /** e.g. `CS1002`, `NU1101`; empty when MSBuild printed none. */
  code: string;
  message: string;
}

const CANONICAL_LINE =
  /^(?<origin>.+?)(?:\((?<loc>\d+(?:[,-]\d+){0,3})\))?\s*:\s*(?<severity>error|warning)(?:\s+(?<code>[A-Za-z]+\d+))?\s*:\s*(?<message>.*?)(?:\s+\[(?<project>[^[\]]+)\])?\s*$/;
/** `1>` node prefixes that MSBuild adds at normal or higher verbosity with parallel builds. */
const NODE_PREFIX = /^\s*\d+>/;
const MAX_LINE_LENGTH = 8192;

/** Parses one output line, or returns undefined when it is no error/warning or cannot be placed. */
export function parseMsbuildDiagnostic(rawLine: string): BuildDiagnostic | undefined {
  if (rawLine.length === 0 || rawLine.length > MAX_LINE_LENGTH) {
    return undefined;
  }
  const line = rawLine.replace(/\r$/, "").replace(NODE_PREFIX, "").trim();
  const match = CANONICAL_LINE.exec(line);
  const groups = match?.groups;
  if (!groups) {
    return undefined;
  }
  const origin = groups.origin.trim();
  const project = groups.project?.trim();
  const file = resolveOriginFile(origin, groups.loc !== undefined, project);
  if (!file) {
    return undefined;
  }
  const [startLine, startColumn, endLine, endColumn] = parseLocation(groups.loc);
  return {
    file,
    line: startLine,
    column: startColumn,
    endLine,
    endColumn,
    severity: groups.severity as BuildDiagnosticSeverity,
    code: groups.code ?? "",
    message: groups.message.trim(),
  };
}

/**
 * The file a problem belongs to. A position means the origin is a source file (relative paths are
 * relative to the project's folder); without one it may be a tool name (`CSC`, `MSBUILD`), in which
 * case the problem is pinned to the project file — the Problems panel needs a file for every entry.
 */
function resolveOriginFile(origin: string, hasLocation: boolean, project: string | undefined): string | undefined {
  const looksLikePath = hasLocation || /[\\/]/.test(origin) || /\.[A-Za-z0-9]+$/.test(origin);
  if (looksLikePath) {
    if (isAbsolute(origin)) {
      return origin;
    }
    return project ? path.join(path.dirname(project), origin) : undefined;
  }
  return project;
}

function isAbsolute(p: string): boolean {
  return path.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");
}

/** `(l)`, `(l,c)`, `(l-l2)`, `(l,c-c2)`, `(l,c,l2,c2)` → [line, column, endLine, endColumn]. */
function parseLocation(loc: string | undefined): [number, number, number, number] {
  if (!loc) {
    return [0, 0, 0, 0];
  }
  const nums = loc.split(/[,-]/).map((n) => Number(n));
  if (loc.includes("-")) {
    // `l-l2` or `l,c-c2`
    if (nums.length === 2) {
      return [nums[0], 1, nums[1], 1];
    }
    return [nums[0], nums[1], nums[0], nums[2]];
  }
  if (nums.length === 4) {
    return [nums[0], nums[1], nums[2], nums[3]];
  }
  const column = nums[1] ?? 1;
  return [nums[0], column, nums[0], column];
}

/**
 * Every distinct error/warning in a build's output. MSBuild repeats each one in its closing summary
 * (and a multi-targeted project reports a problem once per framework), so duplicates are dropped.
 */
export function collectMsbuildDiagnostics(output: string): BuildDiagnostic[] {
  const seen = new Set<string>();
  const result: BuildDiagnostic[] = [];
  for (const line of output.split("\n")) {
    const diagnostic = parseMsbuildDiagnostic(line);
    if (!diagnostic) {
      continue;
    }
    const key = [
      diagnostic.file,
      diagnostic.line,
      diagnostic.column,
      diagnostic.severity,
      diagnostic.code,
      diagnostic.message,
    ].join("\u0000");
    if (!seen.has(key)) {
      seen.add(key);
      result.push(diagnostic);
    }
  }
  return result;
}
