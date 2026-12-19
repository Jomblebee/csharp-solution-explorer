// Which solution is active, decided in one place (docs/design/active-solution.md). Pure functions,
// free of `vscode` and I/O, so every rule is unit-tested; `activeSolutionState.ts` feeds them.

import * as path from "node:path";

/** The outcome of the rules: one active solution, a choice the user has to make, or no solution. */
export type Resolution =
  | { kind: "active"; solution: string; reason: "remembered" | "setting" | "only" }
  | { kind: "choose"; candidates: readonly string[] }
  | { kind: "none" };

export interface ResolveInput {
  /** Solutions discovery found (excludes and .gitignore applied), absolute paths, shallowest first. */
  candidates: readonly string[];
  /** The user's remembered choice for this workspace, already made absolute. */
  remembered?: string;
  /** The `csharpSolutionExplorer.solution` setting (the repository's default), already absolute. */
  configured?: string;
  /** Whether a file exists; a remembered or configured solution that was deleted is skipped. */
  exists: (file: string) => boolean;
}

/**
 * The first rule that applies wins:
 * 1. the remembered choice, if the file still exists (even when discovery would not list it: the
 *    user may have picked it with Browse…);
 * 2. the configured default, if the file exists;
 * 3. exactly one candidate;
 * 4. several candidates: the user chooses (start page);
 * 5. none: no solution, loose projects.
 */
export function resolveActiveSolution(input: ResolveInput): Resolution {
  const { candidates, remembered, configured, exists } = input;
  if (remembered && exists(remembered)) {
    return { kind: "active", solution: remembered, reason: "remembered" };
  }
  if (configured && exists(configured)) {
    return { kind: "active", solution: configured, reason: "setting" };
  }
  if (candidates.length === 1) {
    return { kind: "active", solution: candidates[0], reason: "only" };
  }
  if (candidates.length > 1) {
    return { kind: "choose", candidates: [...candidates] };
  }
  return { kind: "none" };
}

/** A workspace folder as the rules see it: its name and where it is on disk. */
export interface FolderRef {
  name: string;
  fsPath: string;
}

/**
 * How a choice is remembered: the workspace folder's name and the path inside it, with forward
 * slashes. A dev container mounts the folder at another absolute path than the host, and a
 * multi-root workspace may list its folders in another order, so neither an absolute path nor a
 * folder index would survive. A solution outside every folder (picked with Browse…) keeps its
 * absolute path.
 */
export type StoredSolution = { folder: string; path: string } | { absolute: string };

/** The stored form of `file`, relative to the deepest workspace folder that contains it. */
export function toStoredSolution(file: string, folders: readonly FolderRef[]): StoredSolution {
  let best: FolderRef | undefined;
  for (const folder of folders) {
    const relative = path.relative(folder.fsPath, file);
    const inside = relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
    if (inside && (!best || folder.fsPath.length > best.fsPath.length)) {
      best = folder;
    }
  }
  if (!best) {
    return { absolute: file };
  }
  return { folder: best.name, path: path.relative(best.fsPath, file).split(path.sep).join("/") };
}

/**
 * The absolute path of a stored choice in the current workspace, or undefined when its folder is no
 * longer part of it. A workspace with a single folder takes the path against that folder even when
 * the folder was renamed (a clone into another directory name).
 */
export function fromStoredSolution(stored: unknown, folders: readonly FolderRef[]): string | undefined {
  if (!stored || typeof stored !== "object") {
    return undefined;
  }
  const value = stored as Record<string, unknown>;
  if (typeof value.absolute === "string" && value.absolute) {
    return value.absolute;
  }
  if (typeof value.path !== "string" || !value.path || typeof value.folder !== "string") {
    return undefined;
  }
  const folder = folders.find((f) => f.name === value.folder) ?? (folders.length === 1 ? folders[0] : undefined);
  return folder ? path.join(folder.fsPath, ...value.path.split("/")) : undefined;
}

/**
 * The `csharpSolutionExplorer.solution` setting made absolute: taken against the first workspace
 * folder when relative, like the language server's `solutionPath` always was. Empty means unset.
 */
export function resolveConfiguredSolution(raw: unknown, folders: readonly FolderRef[]): string | undefined {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) {
    return undefined;
  }
  if (path.isAbsolute(value)) {
    return value;
  }
  return folders.length > 0 ? path.join(folders[0].fsPath, value) : undefined;
}
