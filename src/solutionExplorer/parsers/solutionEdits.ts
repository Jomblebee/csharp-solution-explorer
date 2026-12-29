// Adding and renaming entries of a .sln or .slnx without producing a solution MSBuild refuses: in a
// .sln no two entries of a solution folder may share a name (MSB5004), folder or project; in a .slnx
// only two folders or two projects may not. Both ignore case. A folder is identified by its GUID in a
// .sln and by its full path in a .slnx, a project by its GUID and its relative path.

import {
  buildSolutionTree,
  CSHARP_PROJECT_TYPE_GUID,
  parseNestedProjects,
  parseSolutionConfigurations,
  parseSolutionFile,
  SOLUTION_FOLDER_TYPE_GUID,
  type SolutionTreeNode,
} from "./slnParser.js";
import {
  addNestedProjectRelation,
  addProjectConfigurationPlatforms,
  addProjectEntry,
  renameProjectEntry,
} from "./slnWriter.js";
import { parseSlnxFile } from "./slnxParser.js";
import { addSlnxFolderEntry, addSlnxProjectEntry, renameSlnxFolderEntry } from "./slnxWriter.js";

/**
 * An entry for the solution folder `parent` (the root when undefined), new or `moving` there from
 * elsewhere, or a new name for `id`.
 */
export type SolutionNameTarget =
  | { kind: SolutionTreeNode["kind"]; parent?: string; moving?: string }
  | { id: string };

interface Located {
  node: SolutionTreeNode;
  siblings: SolutionTreeNode[];
  /** The names of the folders above it. */
  folders: string[];
}

function* walk(siblings: SolutionTreeNode[], folders: string[] = []): Generator<Located> {
  for (const node of siblings) {
    yield { node, siblings, folders };
    if (node.kind === "solutionFolder") {
      yield* walk(node.children, [...folders, node.name]);
    }
  }
}

/** Why the name cannot be used there, or undefined when it can. */
export function solutionNameError(
  text: string,
  isSlnx: boolean,
  name: string,
  target: SolutionNameTarget,
): string | undefined {
  const roots = isSlnx ? parseSlnxFile(text) : buildSolutionTree(parseSolutionFile(text), parseNestedProjects(text));
  const sameId = (guid: string, id: string): boolean => (isSlnx ? guid.toLowerCase() === id.toLowerCase() : guid === id);
  const all = [...walk(roots)];

  let kind: SolutionTreeNode["kind"];
  let self: SolutionTreeNode | undefined;
  let siblings = roots;
  let folders: string[] = [];
  const find = (id: string, of: SolutionTreeNode["kind"]): Located | undefined =>
    all.find(({ node }) => node.kind === of && sameId(node.guid, id));
  if ("id" in target) {
    const found = all.find(({ node }) => sameId(node.guid, target.id));
    if (!found) {
      return undefined;
    }
    ({ node: self, siblings, folders } = found);
    kind = self.kind;
  } else {
    kind = target.kind;
    const parent = target.parent;
    self = target.moving ? find(target.moving, kind)?.node : undefined;
    const found = parent ? find(parent, "solutionFolder") : undefined;
    if (found?.node.kind === "solutionFolder") {
      siblings = found.node.children;
      folders = [...found.folders, found.node.name];
    }
  }

  const taken = siblings.find(
    (node) => node !== self && node.name.toLowerCase() === name.toLowerCase() && (!isSlnx || node.kind === kind),
  );
  if (!taken) {
    return undefined;
  }
  const what = taken.kind === "solutionFolder" ? "folder" : "project";
  return `The solution already has a ${what} '${[...folders, taken.name].join("/")}'.`;
}

export function assertSolutionNameFree(
  text: string,
  isSlnx: boolean,
  name: string,
  target: SolutionNameTarget,
): void {
  const error = solutionNameError(text, isSlnx, name, target);
  if (error) {
    throw new Error(error);
  }
}

/** What the input box of a new or renamed solution folder says about `value`. */
export function solutionFolderNameError(
  text: string,
  isSlnx: boolean,
  value: string,
  target: SolutionNameTarget,
): string | undefined {
  const name = value.trim();
  if (!name) {
    return "Name must not be empty";
  }
  // A separator would nest folders, and in a .sln collide with the full path of another one.
  if (/[\\/"]/.test(name)) {
    return 'Name must not contain / \\ or "';
  }
  return solutionNameError(text, isSlnx, name, target);
}

/** Adds an empty solution folder. `newGuid` is used in a .sln only. */
export function addSolutionFolder(
  text: string,
  isSlnx: boolean,
  name: string,
  parent: string | undefined,
  newGuid: string,
): string {
  assertSolutionNameFree(text, isSlnx, name, { kind: "solutionFolder", parent });
  if (isSlnx) {
    return addSlnxFolderEntry(text, name, parent);
  }
  const updated = addProjectEntry(text, SOLUTION_FOLDER_TYPE_GUID, name, name, newGuid);
  return parent ? addNestedProjectRelation(updated, newGuid, parent) : updated;
}

/** Adds a project under the name of its file. `newGuid` is used in a .sln only. */
export function addSolutionProject(
  text: string,
  isSlnx: boolean,
  name: string,
  relativePath: string,
  parent: string | undefined,
  newGuid: string,
): string {
  assertSolutionNameFree(text, isSlnx, name, { kind: "project", parent });
  if (isSlnx) {
    return addSlnxProjectEntry(text, relativePath, parent);
  }
  let updated = addProjectEntry(text, CSHARP_PROJECT_TYPE_GUID, name, relativePath, newGuid);
  updated = addProjectConfigurationPlatforms(updated, newGuid, parseSolutionConfigurations(text));
  return parent ? addNestedProjectRelation(updated, newGuid, parent) : updated;
}

export function renameSolutionFolder(text: string, isSlnx: boolean, id: string, newName: string): string {
  assertSolutionNameFree(text, isSlnx, newName, { id });
  return isSlnx ? renameSlnxFolderEntry(text, id, newName) : renameProjectEntry(text, id, newName, newName);
}
