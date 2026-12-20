// Which projects, solution folders and solutions hold errors or warnings, counted from the files
// below them. Kept free of `vscode` so it can be unit-tested.

import * as path from "node:path";

/** A project of the tree, with the keys of every node above it that shows its problems too. */
export interface MarkerProject {
  /** The project node's key. */
  key: string;
  /** The project's name, as the tree shows it. */
  name: string;
  /** The project's directory; every problem in a file below it belongs to the project. */
  rootDir: string;
  /** Keys of the solution folders above the project and of its solution, nearest first. */
  containers: string[];
}

export interface MarkerProblem {
  fsPath: string;
  severity: "error" | "warning";
}

export interface ProblemCount {
  errors: number;
  warnings: number;
}

/**
 * Counts the problems per project, solution folder and solution. A problem belongs to the project
 * whose directory holds the file most deeply, so a project nested in another project's folder takes
 * its own files. Problems outside every project (solution items) count nowhere.
 */
export function rollUpProblems(
  projects: MarkerProject[],
  problems: MarkerProblem[],
  ignoreCase = process.platform === "win32",
): Map<string, ProblemCount> {
  const ownerOf = projectFinder(projects, ignoreCase);
  const counts = new Map<string, ProblemCount>();
  const add = (key: string, severity: MarkerProblem["severity"]): void => {
    const count = counts.get(key) ?? { errors: 0, warnings: 0 };
    if (severity === "error") {
      count.errors++;
    } else {
      count.warnings++;
    }
    counts.set(key, count);
  };

  for (const problem of problems) {
    const owner = ownerOf(problem.fsPath);
    if (!owner) {
      continue;
    }
    add(owner.key, problem.severity);
    for (const container of new Set(owner.containers)) {
      add(container, problem.severity);
    }
  }
  return counts;
}

/**
 * A lookup from a file to the project it belongs to: the project whose directory holds the file most
 * deeply, so a project nested in another project's folder takes its own files. Undefined for a file
 * outside every project (a solution item).
 */
export function projectFinder(
  projects: MarkerProject[],
  ignoreCase = process.platform === "win32",
): (fsPath: string) => MarkerProject | undefined {
  const comparable = (p: string): string => {
    const normalized = path.normalize(p);
    return ignoreCase ? normalized.toLowerCase() : normalized;
  };
  // Deepest directory first, so the first match is the owning project.
  const owners = projects
    .map((project) => ({ project, dir: withSeparator(comparable(project.rootDir)) }))
    .sort((a, b) => b.dir.length - a.dir.length);
  return (fsPath) => {
    const file = comparable(fsPath);
    return owners.find((candidate) => file.startsWith(candidate.dir))?.project;
  };
}

/**
 * Counts the problems of nested files (Index.razor.cs, Index.razor.css) on the file they are nested
 * under (Index.razor), and on its parent in turn when that is nested too. VS Code marks a file only
 * with its own problems, so a collapsed parent would hide its companions' errors. `parentOf` returns
 * the fsPath of the file a file is nested under, or undefined; the result is keyed by that fsPath.
 */
export function nestedProblems(
  problems: MarkerProblem[],
  parentOf: (fsPath: string) => string | undefined,
): Map<string, ProblemCount> {
  const counts = new Map<string, ProblemCount>();
  for (const problem of problems) {
    const seen = new Set<string>([problem.fsPath]);
    for (let parent = parentOf(problem.fsPath); parent !== undefined && !seen.has(parent); parent = parentOf(parent)) {
      seen.add(parent);
      const count = counts.get(parent) ?? { errors: 0, warnings: 0 };
      if (problem.severity === "error") {
        count.errors++;
      } else {
        count.warnings++;
      }
      counts.set(parent, count);
    }
  }
  return counts;
}

/** The keys whose counts differ between two roll-ups, so only those nodes are redrawn. */
export function changedKeys(before: Map<string, ProblemCount>, after: Map<string, ProblemCount>): string[] {
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((key) => {
    const a = before.get(key);
    const b = after.get(key);
    return a?.errors !== b?.errors || a?.warnings !== b?.warnings;
  });
}

/** The tooltip of a node's marker, e.g. "2 errors, 1 warning". */
export function describeCount(count: ProblemCount): string {
  const parts: string[] = [];
  if (count.errors > 0) {
    parts.push(`${count.errors} ${count.errors === 1 ? "error" : "errors"}`);
  }
  if (count.warnings > 0) {
    parts.push(`${count.warnings} ${count.warnings === 1 ? "warning" : "warnings"}`);
  }
  return parts.join(", ");
}

function withSeparator(dir: string): string {
  return dir.endsWith(path.sep) ? dir : dir + path.sep;
}
