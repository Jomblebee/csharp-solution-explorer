import * as path from "node:path";
import * as vscode from "vscode";
import { SolutionTreeDataProvider } from "../tree/solutionTreeDataProvider.js";
import {
  isFileNode,
  FolderTreeItem,
  ProjectTreeItem,
  SolutionExplorerTreeItem,
  SolutionTreeItem,
} from "../tree/treeItems.js";
import { TerminalTarget } from "../commandUtils.js";

/** Resolves the on-disk URI a tree node points at (file/folder path, or the .csproj/.sln file). */
function resolveNodeUri(item: unknown): vscode.Uri | undefined {
  if (isFileNode(item) || item instanceof FolderTreeItem) {
    return item.entry.uri;
  }
  if (item instanceof ProjectTreeItem || item instanceof SolutionTreeItem) {
    return item.info.uri;
  }
  return undefined;
}

/** Reveals the node's file/folder in the OS file manager (Finder / Explorer / file manager). */
export function revealInOS(item: unknown): void {
  const uri = resolveNodeUri(item);
  if (uri) {
    void vscode.commands.executeCommand("revealFileInOS", uri);
  }
}

/** Copies the node's full on-disk path (absolute, with the file name) to the clipboard. */
export async function copyPathToClipboard(item: unknown): Promise<void> {
  const uri = resolveNodeUri(item);
  if (uri) {
    await vscode.env.clipboard.writeText(uri.fsPath);
  }
}

/**
 * The file shown in the active editor tab. Falls back from `activeTextEditor` to the tab itself, so
 * non-text editors (images, previews, custom editors) and the modified side of a diff count too.
 */
export function activeEditorUri(): vscode.Uri | undefined {
  const fromText = vscode.window.activeTextEditor?.document.uri;
  if (fromText) {
    return fromText;
  }
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputNotebook) {
    return input.uri;
  }
  if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) {
    return input.modified;
  }
  return undefined;
}

/** Shows the view and waits until it is: it was not reloaded while hidden (see `setViewVisible`). */
async function showView(treeView: vscode.TreeView<SolutionExplorerTreeItem>): Promise<void> {
  let listener: vscode.Disposable | undefined;
  const shown = new Promise<void>((resolve) => {
    listener = treeView.onDidChangeVisibility(() => resolve());
  });
  await vscode.commands.executeCommand("csharpSolutionExplorer.view.focus", { preserveFocus: true });
  await Promise.race([shown, new Promise((resolve) => setTimeout(resolve, SHOW_VIEW_TIMEOUT_MS))]);
  listener?.dispose();
}

const SHOW_VIEW_TIMEOUT_MS = 2000;

/** How long to wait before the one retry when the tree changed under a reveal. */
const REVEAL_RETRY_DELAY_MS = 300;

/**
 * Reveals the active editor's file (or the passed URI) in the Solution Explorer tree. Says so in a
 * notification instead of doing nothing when there is no file or the file belongs to no project.
 */
export async function revealInTree(
  uri: vscode.Uri | undefined,
  provider: SolutionTreeDataProvider,
  treeView: vscode.TreeView<SolutionExplorerTreeItem>,
): Promise<void> {
  const target = uri ?? activeEditorUri();
  if (!target || target.scheme !== "file") {
    void vscode.window.showInformationMessage("C# Solution Explorer: no file is open to show.");
    return;
  }
  if (!treeView.visible) {
    await showView(treeView);
  }
  const reveal = async (): Promise<boolean> => {
    const item = await provider.findTreeItem(target);
    if (!item) {
      return false;
    }
    await provider.reveal(treeView, item, { select: true, focus: false, expand: true });
    return true;
  };
  let found: boolean;
  try {
    found = await reveal();
  } catch {
    // A refresh (file watcher, build output) replaced the tree items mid-reveal; walk it once more.
    await new Promise((resolve) => setTimeout(resolve, REVEAL_RETRY_DELAY_MS));
    found = await reveal();
  }
  if (!found) {
    void vscode.window.showInformationMessage(
      `C# Solution Explorer: "${path.basename(target.fsPath)}" is not part of a project in the solution, so it has no place in the tree.`,
    );
  }
}

/** Opens an integrated terminal whose working directory is the node's folder. */
export function openInTerminal(item: TerminalTarget): void {
  let cwd: vscode.Uri;
  let name: string;
  if (item instanceof SolutionTreeItem) {
    cwd = vscode.Uri.joinPath(item.info.uri, "..");
    name = path.basename(cwd.fsPath);
  } else if (item instanceof ProjectTreeItem) {
    cwd = item.info.rootDir;
    name = item.info.name;
  } else {
    cwd = item.entry.uri;
    name = item.entry.name;
  }
  vscode.window.createTerminal({ name, cwd }).show();
}
