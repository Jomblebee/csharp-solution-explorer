import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { SolutionTreeDataProvider } from "../tree/solutionTreeDataProvider.js";
import { SolutionTreeNode } from "../parsers/slnParser.js";
import { parseSolutionFile } from "../parsers/slnParser.js";
import { removeProjectEntry } from "../parsers/slnWriter.js";
import { removeSlnxFolderEntry, removeSlnxProjectEntry } from "../parsers/slnxWriter.js";
import { renameSolutionFolder, solutionFolderNameError } from "../parsers/solutionEdits.js";
import { isFileNode, FolderTreeItem, NestedFileTreeItem, ProjectTreeItem, SolutionFolderTreeItem } from "../tree/treeItems.js";
import { ProjectInfo, SolutionFolderInfo } from "../types.js";
import { errorMessage, ExistingItemTarget, isExistingItemTarget, toPosixRelative } from "../commandUtils.js";
import {
  checkFolder,
  checkProjectFolder,
  folderDeleteMessage,
  ownsWholeFolder,
  projectDeleteMessage,
  sharedFolderReason,
} from "../projectFolderCheck.js";
import { isCsharpIdentifier } from "../csharpIdentifier.js";
import { applyProjectRename, planProjectRename } from "../projectRename.js";
import { findWorkspaceProjects } from "../workspaceProjects.js";
import { decodeUtf8KeepingBom } from "../../shared/utf8.js";
import { companionRenames, deleteAll, nestedDeleteMessage, Transfer, wasDirtyBefore } from "../nestedGroup.js";
import { findTypeDeclaration } from "./typeDeclaration.js";

function getEntryUri(item: ExistingItemTarget): vscode.Uri {
  if (item instanceof ProjectTreeItem) {
    return item.info.uri;
  }
  if (item instanceof SolutionFolderTreeItem) {
    return item.info.solutionUri;
  }
  return item.entry.uri;
}

function getDisplayName(item: ExistingItemTarget): string {
  if (item instanceof ProjectTreeItem) {
    return item.info.name;
  }
  if (item instanceof SolutionFolderTreeItem) {
    return item.info.name;
  }
  return item.entry.name;
}

export async function rename(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  if (!isExistingItemTarget(item)) {
    return;
  }

  const currentName = getDisplayName(item);
  const newName = await vscode.window.showInputBox({
    prompt: "New name",
    value: currentName,
    validateInput: item instanceof SolutionFolderTreeItem ? await folderRenameCheck(item.info) : undefined,
  });
  if (!newName || newName === currentName) {
    return;
  }

  if (item instanceof ProjectTreeItem) {
    await renameProject(item.info, newName);
  } else if (item instanceof SolutionFolderTreeItem) {
    await writeSolutionFolderName(item.info, newName.trim());
  } else {
    const oldUri = getEntryUri(item);
    const finalName =
      isFileNode(item) && !newName.includes(".")
        ? `${newName}${path.extname(currentName)}`
        : newName;
    const newUri = vscode.Uri.joinPath(oldUri, "..", finalName);
    // A component's nested files are renamed with it; other nesting parents alone for now.
    const nested =
      item instanceof NestedFileTreeItem && [oldUri, newUri].every((uri) => uri.fsPath.toLowerCase().endsWith(".razor"))
        ? companionRenames(
            { from: oldUri.fsPath, to: newUri.fsPath },
            item.companions.map((companion) => companion.uri.fsPath),
          )
        : [];
    await renameFileOrFolder(oldUri, newUri, nested);
  }

  provider.refresh();
}

/** The file name without its last extension. */
function stemOf(uri: vscode.Uri): string {
  return path.basename(uri.fsPath, path.extname(uri.fsPath));
}

/**
 * Renames through a WorkspaceEdit, so open editors follow the file and the rename can be undone.
 * Renaming `Foo.cs` to `Bar.cs` when the file declares a type `Foo` first asks — like Visual Studio —
 * whether to rename the type and all its references too, which the C# language server then does.
 * `nested` are the files that must be renamed with it.
 */
async function renameFileOrFolder(oldUri: vscode.Uri, newUri: vscode.Uri, nested: Transfer[]): Promise<void> {
  const rename = { from: oldUri.fsPath, to: newUri.fsPath };
  if (nested.length > 0) {
    // Refused before anything changes, so that no half of the group is renamed.
    const taken = [rename, ...nested].find(
      ({ from, to }) => from.toLowerCase() !== to.toLowerCase() && fs.existsSync(to),
    );
    if (taken) {
      throw new Error(`'${path.basename(taken.to)}' already exists.`);
    }
  }
  const edit = new vscode.WorkspaceEdit();
  const typeRename = await renameTypeWithFile(oldUri, newUri);
  if (typeRename === "cancelled") {
    return;
  }
  if (typeRename) {
    for (const [uri, edits] of typeRename.entries()) {
      edit.set(uri, edits);
    }
  }
  edit.renameFile(oldUri, newUri);
  const dirtyBefore = new Set(vscode.workspace.textDocuments.filter((doc) => doc.isDirty).map((doc) => doc.uri.fsPath));
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error(`Could not rename '${path.basename(oldUri.fsPath)}'.`);
  }
  // The Razor language server renames nested files itself; this is for when it is not running.
  const left = nested.filter(({ from }) => fs.existsSync(from));
  if (left.length > 0) {
    const rest = new vscode.WorkspaceEdit();
    left.forEach(({ from, to }) => rest.renameFile(vscode.Uri.file(from), vscode.Uri.file(to)));
    if (!(await vscode.workspace.applyEdit(rest))) {
      throw new Error(`Could not rename ${left.map(({ from }) => `'${path.basename(from)}'`).join(", ")}.`);
    }
  }
  await saveWhatTheRenameChanged(dirtyBefore, rename);
}

/**
 * A rename can change many files (the type's or component's usages), some not even open: saved, so
 * that the next build does not see the old names. A file with unsaved changes of its own stays
 * unsaved, since saving it would save the user's work in progress too; and with
 * `files.refactoring.autoSave` off the user wants to review refactorings before saving.
 */
async function saveWhatTheRenameChanged(dirtyBefore: ReadonlySet<string>, rename: Transfer): Promise<void> {
  if (!vscode.workspace.getConfiguration("files").get<boolean>("refactoring.autoSave", true)) {
    return;
  }
  await Promise.all(
    vscode.workspace.textDocuments
      .filter((doc) => doc.uri.scheme === "file" && doc.isDirty && !wasDirtyBefore(doc.uri.fsPath, dirtyBefore, rename))
      .map((doc) => doc.save()),
  );
}

/**
 * The language server's edit renaming the type the file is named after, `undefined` when there is
 * nothing to rename or the user chose "Only the File", or "cancelled" when the dialog was dismissed.
 */
async function renameTypeWithFile(
  oldUri: vscode.Uri,
  newUri: vscode.Uri,
): Promise<vscode.WorkspaceEdit | undefined | "cancelled"> {
  const isCs = (uri: vscode.Uri): boolean => path.extname(uri.fsPath).toLowerCase() === ".cs";
  const oldName = stemOf(oldUri);
  const newName = stemOf(newUri);
  if (!isCs(oldUri) || !isCs(newUri) || oldName === newName || !isCsharpIdentifier(newName)) {
    return undefined;
  }
  const document = await vscode.workspace.openTextDocument(oldUri);
  const offset = findTypeDeclaration(document.getText(), oldName);
  if (offset === undefined) {
    return undefined;
  }
  const RENAME_TYPE = "Rename Type Too";
  const choice = await vscode.window.showInformationMessage(
    `Also rename the type '${oldName}' to '${newName}' and all references to it?`,
    { modal: true, detail: "The C# language server renames it across the solution, like Visual Studio does." },
    RENAME_TYPE,
    "Only the File",
  );
  if (choice === undefined) {
    return "cancelled";
  }
  if (choice !== RENAME_TYPE) {
    return undefined;
  }
  try {
    const typeEdit = await vscode.commands.executeCommand<vscode.WorkspaceEdit | undefined>(
      "vscode.executeDocumentRenameProvider",
      oldUri,
      document.positionAt(offset),
      newName,
    );
    if (typeEdit && typeEdit.size > 0) {
      return typeEdit;
    }
  } catch {
    // fall through to the warning below
  }
  void vscode.window.showWarningMessage(
    `C# Solution Explorer: the C# language server could not rename '${oldName}' (is it running?). Only the file was renamed.`,
  );
  return undefined;
}

async function folderRenameCheck(info: SolutionFolderInfo): Promise<(value: string) => string | undefined> {
  const text = decodeUtf8KeepingBom(await vscode.workspace.fs.readFile(info.solutionUri));
  const isSlnx = info.solutionUri.fsPath.toLowerCase().endsWith(".slnx");
  return (value) => solutionFolderNameError(text, isSlnx, value, { id: info.guid });
}

async function writeSolutionFolderName(info: SolutionFolderInfo, newName: string): Promise<void> {
  if (!info.guid) {
    throw new Error("Solution folder GUID is missing");
  }

  const slnText = decodeUtf8KeepingBom(await vscode.workspace.fs.readFile(info.solutionUri));
  const isSlnx = info.solutionUri.fsPath.toLowerCase().endsWith(".slnx");
  const newSlnText = renameSolutionFolder(slnText, isSlnx, info.guid, newName);
  await vscode.workspace.fs.writeFile(info.solutionUri, new TextEncoder().encode(newSlnText));
}

async function deleteSolutionFolder(info: SolutionFolderInfo): Promise<void> {
  if (!info.guid) {
    throw new Error("Solution folder GUID is missing");
  }

  let slnText = decodeUtf8KeepingBom(await vscode.workspace.fs.readFile(info.solutionUri));

  if (info.solutionUri.fsPath.toLowerCase().endsWith(".slnx")) {
    const newSlnText = removeSlnxFolderEntry(slnText, info.guid);
    await vscode.workspace.fs.writeFile(info.solutionUri, new TextEncoder().encode(newSlnText));
    return;
  }

  function collectDescendantGuids(node: SolutionTreeNode, guids: Set<string>): void {
    if (node.kind === "solutionFolder") {
      guids.add(node.guid);
      for (const child of node.children) {
        collectDescendantGuids(child, guids);
      }
    } else {
      guids.add(node.guid);
    }
  }

  const descendantGuids = new Set<string>();
  for (const child of info.children) {
    collectDescendantGuids(child, descendantGuids);
  }

  for (const guid of descendantGuids) {
    slnText = removeProjectEntry(slnText, guid);
  }
  slnText = removeProjectEntry(slnText, info.guid);

  await vscode.workspace.fs.writeFile(info.solutionUri, new TextEncoder().encode(slnText));
}

async function renameProject(info: ProjectInfo, newName: string): Promise<void> {
  const plan = await planProjectRename({
    projectFile: info.uri.fsPath,
    displayName: info.name,
    newName,
    solution: info.solutionUri && info.guid ? { file: info.solutionUri.fsPath, entry: info.guid } : undefined,
    projects: (await findWorkspaceProjects()).map((project) => project.uri.fsPath),
    workspaceFolders: workspaceFolderPaths(),
  });
  await applyProjectRename(plan, {
    rename: async (from, to) => vscode.workspace.fs.rename(vscode.Uri.file(from), vscode.Uri.file(to)),
    write: async (file, bytes) => vscode.workspace.fs.writeFile(vscode.Uri.file(file), bytes),
  });
  if (plan.sharedFolder) {
    void vscode.window.showInformationMessage(
      `Only the project file was renamed, because the project's folder ${sharedFolderReason(plan.sharedFolder)}.`,
    );
  }
}

function workspaceFolderPaths(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
}

export async function deleteItem(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  if (!isExistingItemTarget(item)) {
    return;
  }

  if (item instanceof ProjectTreeItem) {
    if (await deleteProject(item.info)) {
      provider.refresh();
    }
    return;
  }

  const itemName = getDisplayName(item);
  let message: string;
  if (item instanceof SolutionFolderTreeItem) {
    message = `Delete '${itemName}'? Projects it contains will also be removed from the solution. This action cannot be undone.`;
  } else if (item instanceof FolderTreeItem) {
    message = folderDeleteMessage(itemName, await checkFolder(item.entry.uri.fsPath, workspaceFolderPaths()));
  } else if (item instanceof NestedFileTreeItem) {
    message = nestedDeleteMessage(itemName, item.companions.map((companion) => companion.name));
  } else {
    message = `Delete '${itemName}'? The file will be moved to the trash.`;
  }

  const confirmation = await vscode.window.showWarningMessage(message, { modal: true }, "Delete");
  if (confirmation !== "Delete") {
    return;
  }

  if (item instanceof SolutionFolderTreeItem) {
    await deleteSolutionFolder(item.info);
  } else if (item instanceof NestedFileTreeItem) {
    // The parent goes last: after a failure it is still there with the files that are left.
    const files = [...item.companions, item.entry].map((entry) => entry.uri.fsPath).filter((file) => fs.existsSync(file));
    try {
      await deleteAll(files, async (file) => vscode.workspace.fs.delete(vscode.Uri.file(file), { useTrash: true }));
    } finally {
      provider.refresh();
    }
  } else {
    await vscode.workspace.fs.delete(getEntryUri(item), { recursive: true, useTrash: true });
  }

  provider.refresh();
}

/** Deletes the project's folder, or only the project file when the folder is shared. False when cancelled. */
async function deleteProject(info: ProjectInfo): Promise<boolean> {
  const check = await checkProjectFolder(info.uri.fsPath, workspaceFolderPaths());
  const message = projectDeleteMessage(info.name, info.uri.fsPath, check);
  if ((await vscode.window.showWarningMessage(message, { modal: true }, "Delete")) !== "Delete") {
    return false;
  }

  if (ownsWholeFolder(check)) {
    await vscode.workspace.fs.delete(info.rootDir, { recursive: true, useTrash: true });
  } else {
    await vscode.workspace.fs.delete(info.uri, { useTrash: true });
  }

  if (info.solutionUri) {
    const solutionDir = vscode.Uri.joinPath(info.solutionUri, "..");
    const relativePath = toPosixRelative(solutionDir.fsPath, info.uri.fsPath);
    const slnText = decodeUtf8KeepingBom(await vscode.workspace.fs.readFile(info.solutionUri));

    try {
      let newSlnText: string;
      if (info.solutionUri.fsPath.toLowerCase().endsWith(".slnx")) {
        newSlnText = removeSlnxProjectEntry(slnText, relativePath);
      } else {
        const guid = parseSolutionFile(slnText).find(
          (ref) => ref.relativePath.toLowerCase() === relativePath.toLowerCase(),
        )?.projectGuid;
        if (!guid) {return true;}
        newSlnText = removeProjectEntry(slnText, guid);
      }
      await vscode.workspace.fs.writeFile(info.solutionUri, new TextEncoder().encode(newSlnText));
    } catch (err) {
      throw new Error(
        `Project files were deleted, but updating '${path.basename(info.solutionUri.fsPath)}' failed: ` +
          `${errorMessage(err)}. Remove the stale entry manually.`,
      );
    }
  }
  return true;
}
