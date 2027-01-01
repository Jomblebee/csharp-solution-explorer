// "Adjust Namespaces" on a project or folder, and the question after moving C# files: makes each file's
// namespace match its folder, like Rider's Adjust Namespaces and Visual Studio's Sync Namespaces. Roslyn
// does the work through its "Change namespace to '…'" refactoring, which also updates `using`s and
// qualified names in the files that use the types.

import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { FolderTreeItem, ProjectTreeItem } from "../tree/treeItems.js";
import { changeNamespaceTarget, describeChange, findNamespaceDeclaration, isAdjustableSource } from "./namespaceSync.js";
import { declaredNamespaces, declaredTypes, namespaceExists, updateRazorNamespaces, type MovedTypes } from "./razorUsings.js";
import { saveRefactoring } from "./saveRefactoring.js";

const SKIP_DIRS = new Set(["bin", "obj", ".git", ".vs", "node_modules"]);
/** How long to wait for the language server to see moved files in their new folder. */
const MOVED_FILES_WAIT_MS = 15_000;
const POLL_MS = 750;
/** Once some moved files are known, the others get this many more looks: they may need no change. */
const LOOKS_WITHOUT_NEWS = 4;
/** Files asked about at the same time. */
const PARALLEL = 8;

interface PlannedChange {
  uri: vscode.Uri;
  from: string;
  to: string;
}

/** Context-menu entry on a project or folder (tree node, or the Uri of a folder). */
export async function adjustNamespacesCommand(item: unknown): Promise<void> {
  const dir =
    item instanceof ProjectTreeItem
      ? item.info.rootDir
      : item instanceof FolderTreeItem
        ? item.entry.uri
        : item instanceof vscode.Uri
          ? item
          : undefined;
  if (!dir) {
    throw new Error("Select a project or folder in the Solution Explorer first.");
  }
  const notReady = await whyServerCannotHelp();
  if (notReady) {
    throw new Error(notReady);
  }
  const files = filesBelow(dir.fsPath).filter(isAdjustableSource).map((file) => vscode.Uri.file(file));
  const plan = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "Checking namespaces…", cancellable: true },
    async (_progress, token) => {
      const found = await findChanges(files, token);
      return token.isCancellationRequested ? undefined : found;
    },
  );
  if (!plan) {
    return;
  }
  if (plan.length === 0) {
    void vscode.window.showInformationMessage(`No namespace to change under '${path.basename(dir.fsPath)}'.`);
    return;
  }
  const picked = await vscode.window.showQuickPick(
    plan.map((change) => ({ ...describeChange(change, vscode.workspace.asRelativePath(change.uri)), picked: true, change })),
    {
      canPickMany: true,
      matchOnDescription: true,
      title: "Adjust Namespaces",
      placeHolder: "Namespaces to change. References are updated too.",
    },
  );
  if (picked && picked.length > 0) {
    await applyChanges(picked.map((p) => p.change));
  }
}

/**
 * After files or folders were moved to `moved`: asks whether to adjust the namespaces that no longer
 * match, and stays silent when there are none. Do not await it in the move itself, it waits for the server.
 */
export async function offerAfterMove(moved: string[]): Promise<void> {
  const all = moved.flatMap((file) => (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() ? filesBelow(file) : [file]));
  const files = all.filter(isAdjustableSource).map((file) => vscode.Uri.file(file));
  if (files.length === 0 || (await whyServerCannotHelp())) {
    return;
  }
  await vscode.commands.executeCommand("csharpSolutionExplorer.internal.filesCreated", all);
  const plan = await waitForChanges(files);
  if (plan.length === 0) {
    return;
  }
  const [first] = plan;
  const ADJUST = plan.length === 1 ? "Adjust Namespace" : "Adjust Namespaces";
  const question =
    plan.length === 1
      ? `Change the namespace of '${path.basename(first.uri.fsPath)}' from '${first.from}' to '${first.to}', and update the references?`
      : `Change the namespaces of ${plan.length} moved C# files to match their new folder, and update the references?`;
  if ((await vscode.window.showInformationMessage(question, ADJUST)) === ADJUST) {
    await applyChanges(plan);
  }
}

async function whyServerCannotHelp(): Promise<string | undefined> {
  const status = await vscode.commands.executeCommand<{ phase: string; activity?: string }>(
    "csharpSolutionExplorer.internal.languageServerStatus",
  );
  if (status.phase !== "running") {
    return "Adjusting namespaces needs the C# language server, which is not running.";
  }
  return status.activity ? "The C# language server is still loading. Try again when it has finished." : undefined;
}

/** Every file below `dir` that belongs to the same project. */
function filesBelow(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    if (current !== dir && entries.some((entry) => entry.name.endsWith(".csproj"))) {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
        walk(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  };
  walk(dir);
  return out;
}

/** The namespace changes Roslyn offers for `files` right now, in their order. */
async function findChanges(files: vscode.Uri[], token?: vscode.CancellationToken): Promise<PlannedChange[]> {
  const found: (PlannedChange | undefined)[] = [];
  let next = 0;
  const work = async (): Promise<void> => {
    while (next < files.length && !token?.isCancellationRequested) {
      const index = next++;
      const uri = files[index];
      const change = await findChangeAction(uri, false);
      found[index] = change && { uri, from: change.from, to: change.to };
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  return found.filter((change) => change !== undefined);
}

/** As `findChanges`, asked again until the server has seen the files in their new folder. */
async function waitForChanges(files: vscode.Uri[]): Promise<PlannedChange[]> {
  const deadline = Date.now() + MOVED_FILES_WAIT_MS;
  let plan: PlannedChange[] = [];
  let looksWithoutNews = 0;
  while (Date.now() < deadline && plan.length < files.length && looksWithoutNews < LOOKS_WITHOUT_NEWS) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const now = await findChanges(files);
    looksWithoutNews = now.length > 0 && now.length === plan.length ? looksWithoutNews + 1 : 0;
    plan = now;
  }
  return plan;
}

/** Roslyn's change-namespace action at the file's namespace name, with its edit when `resolve` is set. */
async function findChangeAction(
  uri: vscode.Uri,
  resolve: boolean,
): Promise<{ action: vscode.CodeAction; from: string; to: string } | undefined> {
  let document: vscode.TextDocument;
  try {
    document = await vscode.workspace.openTextDocument(uri);
  } catch {
    return undefined; // Deleted or moved on meanwhile.
  }
  const declaration = findNamespaceDeclaration(document.getText());
  if (!declaration) {
    return undefined;
  }
  const at = document.positionAt(declaration.start);
  const actions = await vscode.commands.executeCommand<vscode.CodeAction[] | undefined>(
    "vscode.executeCodeActionProvider",
    uri,
    new vscode.Range(at, at),
    vscode.CodeActionKind.Refactor.value,
    resolve ? 100 : 0,
  );
  for (const action of actions ?? []) {
    const to = changeNamespaceTarget(action.title);
    if (to && to !== declaration.name) {
      return { action, from: declaration.name, to };
    }
  }
  return undefined;
}

/** Applies the changes one file at a time, since each edit can touch the other files too, then saves. */
async function applyChanges(plan: PlannedChange[]): Promise<void> {
  const dirtyBefore = new Set(vscode.workspace.textDocuments.filter((doc) => doc.isDirty).map((doc) => doc.uri.toString()));
  const touched = new Set<string>();
  const failed: string[] = [];
  const done: MovedTypes[] = [];
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "Adjusting namespaces", cancellable: true },
    async (progress, token) => {
      for (const { uri, to } of plan) {
        if (token.isCancellationRequested) {
          break;
        }
        const name = path.basename(uri.fsPath);
        progress.report({ message: name, increment: 100 / plan.length });
        // Asked again right before applying: an earlier change may have edited this file.
        const found = await findChangeAction(uri, true);
        const edit = found?.to === to ? found.action.edit : undefined;
        // Not marked as a refactoring: VS Code would then save every file, the user's work in progress too.
        if (!edit || !(await vscode.workspace.applyEdit(edit))) {
          failed.push(name);
          continue;
        }
        done.push({ from: found!.from, to, types: declaredTypes(await textOf(uri)) });
        edit.entries().forEach(([changed]) => touched.add(changed.toString()));
      }
      (await updateRazorFiles(done)).forEach((changed) => touched.add(changed.toString()));
    },
  );
  await saveRefactoring((doc) => touched.has(doc.uri.toString()) && !dirtyBefore.has(doc.uri.toString()));
  if (failed.length > 0) {
    void vscode.window.showWarningMessage(
      `Changed ${done.length} of ${plan.length} namespaces. The C# language server offered no change for: ${failed.join(", ")}.`,
    );
  }
}

/** Roslyn changes C# files only; see razorUsings.ts. Returns the changed files. */
async function updateRazorFiles(moves: MovedTypes[]): Promise<vscode.Uri[]> {
  const exclude = "**/{bin,obj,node_modules}/**";
  const razorFiles = moves.length > 0 ? await vscode.workspace.findFiles("**/*.{razor,cshtml}", exclude) : [];
  if (razorFiles.length === 0) {
    return [];
  }
  const declared = new Set<string>();
  for (const file of await vscode.workspace.findFiles("**/*.cs", exclude)) {
    declaredNamespaces(await textOf(file)).forEach((name) => declared.add(name));
  }
  // A folder of components is a namespace too.
  const componentFolders = [...new Set(razorFiles.map((file) => `.${path.dirname(file.fsPath).split(path.sep).join(".")}.`))];
  const exists = (name: string): boolean =>
    namespaceExists(name, declared) || componentFolders.some((folder) => folder.includes(`.${name}.`));

  const edit = new vscode.WorkspaceEdit();
  for (const file of razorFiles) {
    const onDisk = await textOf(file);
    if (updateRazorNamespaces(onDisk, moves, exists) !== onDisk) {
      const document = await vscode.workspace.openTextDocument(file);
      const text = document.getText();
      edit.replace(file, new vscode.Range(new vscode.Position(0, 0), document.positionAt(text.length)), updateRazorNamespaces(text, moves, exists));
    }
  }
  if (edit.size === 0) {
    return [];
  }
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error("The namespaces were changed, but not the @using lines in the Razor files.");
  }
  return edit.entries().map(([uri]) => uri);
}

/** What the file holds, with unsaved changes. */
async function textOf(uri: vscode.Uri): Promise<string> {
  const open = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
  return open?.getText() ?? new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}
