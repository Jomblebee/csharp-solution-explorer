// Which projects belong to the active solution (docs/design/active-solution.md, step 3). Pure, so
// the scoping rules are unit-tested; `workspaceProjects.ts` feeds it the files it read.

import * as path from "node:path";
import type { Resolution } from "./activeSolutionRules.js";

export interface ScopeInput {
  /** The active-solution answer. */
  resolution: Resolution;
  /** Every project discovery finds in the workspace (excludes and .gitignore applied). */
  workspaceProjects: readonly string[];
  /** The active solution's project paths relative to its directory (forward slashes); empty otherwise. */
  solutionProjects: readonly string[];
  /** Workspace folders that contain no solution at all; their projects stay visible, as in the tree. */
  foldersWithoutSolution: readonly string[];
  exists: (file: string) => boolean;
}

/**
 * The projects the Test Explorer and the project pickers offer:
 * - a solution is active: its projects that exist on disk, plus the projects of workspace folders
 *   without any solution (the tree shows those too);
 * - no solution in the workspace: every project, as before;
 * - a choice is pending: none, like the empty tree behind the start page.
 */
export function scopeProjects(input: ScopeInput): string[] {
  const { resolution, workspaceProjects, solutionProjects, foldersWithoutSolution, exists } = input;
  if (resolution.kind === "none") {
    return [...workspaceProjects];
  }
  if (resolution.kind === "choose") {
    return [];
  }
  const solutionDir = path.dirname(resolution.solution);
  const result = new Map<string, string>();
  for (const relative of solutionProjects) {
    const file = path.join(solutionDir, ...relative.split(/[\\/]/));
    if (exists(file)) {
      result.set(key(file), file);
    }
  }
  for (const file of workspaceProjects) {
    if (foldersWithoutSolution.some((folder) => isInside(folder, file))) {
      result.set(key(file), file);
    }
  }
  return [...result.values()];
}

function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function key(file: string): string {
  const normalized = path.normalize(file);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}
