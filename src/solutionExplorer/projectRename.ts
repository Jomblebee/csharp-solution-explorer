// Renaming a project: its file, its folder, its solution entry and the references to it. The plan reads
// and checks everything before the first change, and a failed step undoes the steps before it. The
// caller passes the functions that write, so that VS Code does the renames and open editors follow.

import * as fs from "node:fs";
import * as path from "node:path";
import { errorText } from "../shared/errorText.js";
import { decodeUtf8KeepingBom } from "../shared/utf8.js";
import { toPosixRelative } from "./fsPathUtils.js";
import { type PathRename, renameInProjectReferences } from "./parsers/csprojWriter.js";
import { renameProjectEntry } from "./parsers/slnWriter.js";
import { renameSlnxProjectEntry } from "./parsers/slnxWriter.js";
import { assertSolutionNameFree } from "./parsers/solutionEdits.js";
import { checkProjectFolder, ownsWholeFolder, ProjectFolderCheck } from "./projectFolderCheck.js";

/** What Visual Studio refuses too, plus characters with a meaning in MSBuild paths. */
const INVALID_NAME = /[/?:&\\*"<>|#%$@;']|^\s|[\s.]$/;

export interface ProjectRenameOptions {
  projectFile: string;
  /** The project's name in the tree. The folder is renamed too when it has this name. */
  displayName: string;
  newName: string;
  /** The solution and the project's entry in it: the GUID in a .sln, the path in a .slnx. */
  solution?: { file: string; entry: string };
  /** The projects whose references are updated. */
  projects: readonly string[];
  workspaceFolders: readonly string[];
}

export interface ProjectRenamePlan {
  moves: { from: string; to: string }[];
  /** The files to write after the moves, at the paths they have then. */
  edits: { file: string; before: Uint8Array; after: Uint8Array }[];
  /** Set when the folder keeps its name because it holds something else too. */
  sharedFolder?: ProjectFolderCheck;
}

export interface RenameFs {
  rename(from: string, to: string): Promise<void>;
  write(file: string, bytes: Uint8Array): Promise<void>;
}

/** Works out all changes. Changes nothing itself, and throws when the project cannot be renamed. */
export async function planProjectRename(options: ProjectRenameOptions): Promise<ProjectRenamePlan> {
  const { projectFile, newName, solution } = options;
  if (INVALID_NAME.test(newName)) {
    throw new Error(
      `'${newName}' cannot be used as a project name. It must not contain / \\ ? : * " < > | # % & $ @ ; ' ` +
        "or start with a space or end with a space or dot.",
    );
  }

  const folder = path.dirname(projectFile);
  const newFileName = newName + path.extname(projectFile);
  const moves: ProjectRenamePlan["moves"] = [];
  const renames: PathRename[] = [];
  const addMove = async (from: string, to: string): Promise<void> => {
    if (from === to) {
      return;
    }
    if (fs.existsSync(to) && !(await isSameFile(from, to))) {
      throw new Error(`'${path.basename(to)}' already exists in '${path.dirname(to)}'. Nothing was renamed.`);
    }
    moves.push({ from, to });
    renames.push({ from, toName: path.basename(to) });
  };

  await addMove(projectFile, path.join(folder, newFileName));
  let newFolder = folder;
  let sharedFolder: ProjectFolderCheck | undefined;
  if (path.basename(folder) === options.displayName) {
    const check = await checkProjectFolder(projectFile, options.workspaceFolders);
    if (ownsWholeFolder(check)) {
      newFolder = path.join(path.dirname(folder), newName);
      await addMove(folder, newFolder);
    } else {
      sharedFolder = check;
    }
  }
  const newProjectFile = path.join(newFolder, newFileName);

  const edits: ProjectRenamePlan["edits"] = [];
  const addEdit = async (file: string, newPath: string, edit: (text: string) => string): Promise<boolean> => {
    const before = await fs.promises.readFile(file);
    const text = decodeUtf8KeepingBom(before);
    const updated = edit(text);
    if (updated !== text) {
      edits.push({ file: newPath, before, after: new TextEncoder().encode(updated) });
    }
    return updated !== text;
  };

  if (solution) {
    const solutionDir = path.dirname(solution.file);
    const oldPath = toPosixRelative(solutionDir, projectFile);
    const newPath = toPosixRelative(solutionDir, newProjectFile);
    const found = await addEdit(solution.file, solution.file, (text) => {
      const isSlnx = solution.file.toLowerCase().endsWith(".slnx");
      assertSolutionNameFree(text, isSlnx, newName, { id: solution.entry });
      if (isSlnx) {
        return renameSlnxProjectEntry(text, solution.entry, newPath);
      }
      const usesBackslash = text.includes(`"${oldPath.replaceAll("/", "\\")}"`);
      return renameProjectEntry(text, solution.entry, newName, usesBackslash ? newPath.replaceAll("/", "\\") : newPath);
    });
    if (!found) {
      throw new Error(`The project was not found in '${path.basename(solution.file)}'. Nothing was renamed.`);
    }
  }

  // On a file system that ignores case, references may be written in another case than the file.
  const ignoreCase = await isSameFile(projectFile, projectFile.toUpperCase());
  const comparable = (file: string): string => (ignoreCase ? file.toLowerCase() : file);
  const others = options.projects.filter((file) => comparable(file) !== comparable(projectFile));
  for (const file of new Set([projectFile, ...others])) {
    await addEdit(file, file === projectFile ? newProjectFile : file, (text) =>
      renameInProjectReferences(text, path.dirname(file), renames, ignoreCase),
    );
  }

  return { moves, edits, sharedFolder };
}

/** Carries out the plan. When a step fails, undoes what was done and throws the step's error. */
export async function applyProjectRename(plan: ProjectRenamePlan, files: RenameFs): Promise<void> {
  const undo: (() => Promise<void>)[] = [];
  try {
    for (const { from, to } of plan.moves) {
      await files.rename(from, to);
      undo.unshift(() => files.rename(to, from));
    }
    for (const { file, before, after } of plan.edits) {
      // Before the write: a write that fails can leave a part of the new text behind.
      undo.unshift(async () => {
        if (!(await fs.promises.readFile(file)).equals(before)) {
          await files.write(file, before);
        }
      });
      await files.write(file, after);
    }
  } catch (err) {
    const failures: string[] = [];
    for (const step of undo) {
      await step().catch((undoErr: unknown) => failures.push(errorText(undoErr)));
    }
    if (failures.length > 0) {
      throw new Error(
        `Rename failed (${errorText(err)}) and automatic rollback also failed (${failures.join("; ")}). ` +
          "The project is left in an inconsistent state and must be fixed manually.",
      );
    }
    throw err;
  }
}

/** Whether both paths lead to the same file or folder, as after a change of case on macOS and Windows. */
async function isSameFile(a: string, b: string): Promise<boolean> {
  try {
    const [statA, statB] = await Promise.all([a, b].map((file) => fs.promises.stat(file, { bigint: true })));
    return statA.ino === statB.ino && statA.dev === statB.dev;
  } catch {
    return false;
  }
}
