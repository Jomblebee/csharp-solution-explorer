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

/** A file's errors and warnings, counted once per file rather than once per problem. */
export interface FileProblems extends ProblemCount {
  fsPath: string;
}

/** Adds up the problems per file, so the roll-ups below look each file up once. */
export function problemsPerFile(problems: MarkerProblem[]): FileProblems[] {
  const byFile = new Map<string, FileProblems>();
  for (const problem of problems) {
    let file = byFile.get(problem.fsPath);
    if (!file) {
      file = { fsPath: problem.fsPath, errors: 0, warnings: 0 };
      byFile.set(problem.fsPath, file);
    }
    if (problem.severity === "error") {
      file.errors++;
    } else {
      file.warnings++;
    }
  }
  return [...byFile.values()];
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
  return rollUpFileProblems(projects, problemsPerFile(problems), ignoreCase);
}

/** `rollUpProblems` for problems already counted per file: one project lookup per file. */
export function rollUpFileProblems(
  projects: MarkerProject[],
  files: FileProblems[],
  ignoreCase = process.platform === "win32",
): Map<string, ProblemCount> {
  const ownerOf = projectFinder(projects, ignoreCase);
  const counts = new Map<string, ProblemCount>();
  const add = (key: string, file: FileProblems): void => {
    const count = counts.get(key);
    if (count) {
      count.errors += file.errors;
      count.warnings += file.warnings;
    } else {
      counts.set(key, { errors: file.errors, warnings: file.warnings });
    }
  };
  // The nodes above a project, each once even when the solution lists a folder twice.
  const above = new Map<MarkerProject, string[]>();

  for (const file of files) {
    const owner = ownerOf(file.fsPath);
    if (!owner) {
      continue;
    }
    add(owner.key, file);
    let containers = above.get(owner);
    if (!containers) {
      containers = [...new Set(owner.containers)];
      above.set(owner, containers);
    }
    for (const container of containers) {
      add(container, file);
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
  return nestedFileProblems(problemsPerFile(problems), parentOf);
}

/** `nestedProblems` for problems already counted per file: `parentOf` is asked once per file. */
export function nestedFileProblems(
  files: FileProblems[],
  parentOf: (fsPath: string) => string | undefined,
): Map<string, ProblemCount> {
  const counts = new Map<string, ProblemCount>();
  for (const file of files) {
    const seen = new Set<string>([file.fsPath]);
    for (let parent = parentOf(file.fsPath); parent !== undefined && !seen.has(parent); parent = parentOf(parent)) {
      seen.add(parent);
      const count = counts.get(parent) ?? { errors: 0, warnings: 0 };
      count.errors += file.errors;
      count.warnings += file.warnings;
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
