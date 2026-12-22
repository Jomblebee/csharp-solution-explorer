import * as fs from "node:fs";
import * as path from "node:path";
import { isInsideOrEqual } from "./fsPathUtils.js";

/** MSBuild project files of any kind (.csproj, .fsproj, .vcxproj, .proj, …) and solution files. */
const PROJECT_OR_SOLUTION_FILE = /\.(\w*proj|sln|slnx|slnf)$/i;
const PROJECT_FILE = /\.\w*proj$/i;

export interface ProjectFolderCheck {
  /** Projects, solutions and repositories other than the project itself (relative paths), and workspace folders. */
  foreign: string[];
  /** Folders that could not be read, relative to the checked folder ("." for the folder itself). */
  unreadable: string[];
}

/** Whether deleting the project may delete its whole folder: only when the check saw all of it and found nothing. */
export function ownsWholeFolder(check: ProjectFolderCheck): boolean {
  return check.foreign.length === 0 && check.unreadable.length === 0;
}

/**
 * Looks in the project's folder, at any depth, for other project files, solution files and
 * repositories, and for workspace folders. Skips nothing by name: a real project can lie below `bin` or
 * `node_modules` too. Does not follow symlinks. Never throws; see `unreadable`.
 */
export function checkProjectFolder(
  projectFile: string,
  workspaceFolders: readonly string[],
): Promise<ProjectFolderCheck> {
  return checkFolder(path.dirname(projectFile), workspaceFolders, projectFile);
}

/** The same for any folder; `projectFile` in it is not reported. */
export async function checkFolder(
  root: string,
  workspaceFolders: readonly string[],
  projectFile?: string,
): Promise<ProjectFolderCheck> {
  const check: ProjectFolderCheck = { foreign: [], unreadable: [] };

  const realRoot = await realPath(root);
  for (const folder of workspaceFolders) {
    if (isInsideOrEqual(folder, root) || isInsideOrEqual(await realPath(folder), realRoot)) {
      check.foreign.push(`workspace folder '${path.basename(folder)}'`);
    }
  }

  const walk = async (dir: string, prefix: string): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      check.unreadable.push(prefix.slice(0, -1) || ".");
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    const ownName = projectFile && prefix === "" ? findOwnName(projectFile, entries) : undefined;
    for (const entry of entries) {
      const isGit = entry.name.toLowerCase() === ".git";
      if (isGit || (!entry.isDirectory() && entry.name !== ownName && PROJECT_OR_SOLUTION_FILE.test(entry.name))) {
        check.foreign.push(prefix + entry.name);
      } else if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name), `${prefix}${entry.name}/`);
      }
    }
  };
  await walk(root, "");
  return check;
}

/** The project file's name as it is on disk: the solution may write it in another case. */
function findOwnName(projectFile: string, entries: fs.Dirent[]): string | undefined {
  const name = path.basename(projectFile);
  if (entries.some((entry) => entry.name === name) || !fs.existsSync(projectFile)) {
    return name;
  }
  return entries.find((entry) => entry.name.toLowerCase() === name.toLowerCase())?.name;
}

async function realPath(fsPath: string): Promise<string> {
  return fs.promises.realpath(fsPath).catch(() => fsPath);
}

/** The question asked before a project is deleted. */
export function projectDeleteMessage(name: string, projectFile: string, check: ProjectFolderCheck): string {
  if (ownsWholeFolder(check)) {
    const folder = path.basename(path.dirname(projectFile));
    return `Delete '${name}'? The project's folder '${folder}' and everything in it will be moved to the trash.`;
  }
  return (
    `Delete '${name}'? Only '${path.basename(projectFile)}' will be moved to the trash. ` +
    `All other files stay, because the project's folder ${sharedFolderReason(check)}.`
  );
}

/** Why the project's folder is left alone; continues "the project's folder …". */
export function sharedFolderReason(check: ProjectFolderCheck): string {
  return check.foreign.length > 0 ? `also contains: ${nameFirst(check.foreign, 3)}` : "could not be checked completely";
}

/** The question asked before a plain folder is deleted. */
export function folderDeleteMessage(name: string, check: ProjectFolderCheck): string {
  let message = `Delete '${name}'? The folder and everything in it will be moved to the trash.`;
  if (check.foreign.length > 0) {
    message += ` It contains: ${nameFirst(check.foreign, 10)}.`;
  }
  if (check.foreign.some((entry) => PROJECT_FILE.test(entry))) {
    message += " Entries of deleted projects stay in the solution.";
  }
  if (check.unreadable.length > 0) {
    message += " It could not be checked completely for projects and repositories.";
  }
  return message;
}

function nameFirst(names: string[], max: number): string {
  const more = names.length - max;
  return `${names.slice(0, max).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}
