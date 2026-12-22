import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { applyCursorTemplate, buildNamespace, readRootNamespace } from "../csharpTemplates.js";
import { basenameWithoutExtension } from "../fsPathUtils.js";
import { SolutionTreeDataProvider } from "../tree/solutionTreeDataProvider.js";
import { FileTreeItem, FolderTreeItem, NestedFileTreeItem, ProjectTreeItem, SolutionFolderTreeItem } from "../tree/treeItems.js";
import { isNewItemTarget, NewItemTarget, validateNewName } from "../commandUtils.js";
import { findWorkspaceProjects, projectFromUri } from "../workspaceProjects.js";
import { getStartupProjectFsPath } from "../launchProfiles/launchProfileState.js";
import { planQuickAdd, QuickAddKind } from "./quickAddPlan.js";

function getTargetDirUri(item: NewItemTarget): vscode.Uri {
  if (item instanceof FolderTreeItem) {
    return item.entry.uri;
  }
  if (item instanceof SolutionFolderTreeItem) {
    return item.info.solutionDir;
  }
  return item.info.rootDir;
}

function validateNewCsharpName(value: string, dirPath: string, suffix: string): string | undefined {
  if (!value.trim()) {
    return "Name must not be empty";
  }
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
    return "Must be a valid C# identifier: start with a letter or underscore, then letters, digits, or underscores only";
  }
  if (fs.existsSync(path.join(dirPath, `${value}${suffix}`))) {
    return "A file or folder with that name already exists";
  }
  return undefined;
}

function resolveTemplate(key: string): string | undefined {
  const setting = vscode.workspace.getConfiguration("csharpSolutionExplorer").get<string>(key) ?? "";
  if (!setting.trim()) { return undefined; }
  return setting;
}

interface NewCsharpFileOptions {
  templateKey: string;
  typeName: string;
  prompt: string;
  placeholder: string;
  extension: ".cs" | ".razor";
  initialValue?: string;
  requiresUppercase?: boolean;
}

async function createNewCsharpFile(
  item: unknown,
  provider: SolutionTreeDataProvider,
  opts: NewCsharpFileOptions,
): Promise<void> {
  if (!isNewItemTarget(item)) {
    return;
  }

  const template = resolveTemplate(opts.templateKey);
  if (!template) {
    vscode.window.showErrorMessage(
      `C# Solution Explorer: The ${opts.typeName} template setting is empty. Restore the default by clicking the reset icon in Settings.`,
    );
    return;
  }

  const targetDirUri = getTargetDirUri(item);
  const name = await vscode.window.showInputBox({
    prompt: opts.prompt,
    placeHolder: opts.placeholder,
    value: opts.initialValue,
    valueSelection: opts.initialValue !== undefined ? [opts.initialValue.length, opts.initialValue.length] : undefined,
    validateInput: (value) => {
      const baseError = validateNewCsharpName(value, targetDirUri.fsPath, opts.extension);
      if (baseError) {
        return baseError;
      }
      if (opts.requiresUppercase && value && !/^[A-Z]/.test(value)) {
        return "Razor component names must start with an uppercase letter (Blazor convention)";
      }
      return undefined;
    },
  });
  if (!name) {
    return;
  }

  await writeCsharpFileFromTemplate(template, targetDirUri, name, opts.extension, provider, item);
}

/**
 * Writes `<name><extension>` into `targetDirUri` from a template, with the namespace derived from the
 * owning project and the folder, then opens it with the cursor at the template's `$0`.
 */
async function writeCsharpFileFromTemplate(
  template: string,
  targetDirUri: vscode.Uri,
  name: string,
  extension: string,
  provider: SolutionTreeDataProvider,
  item?: NewItemTarget,
): Promise<vscode.Uri> {
  let rootNamespace: string;
  let projectRootDirPath: string;
  if (item instanceof ProjectTreeItem) {
    rootNamespace = (await tryReadRootNamespace(item.info.uri.fsPath)) ?? item.info.name;
    projectRootDirPath = item.info.rootDir.fsPath;
  } else {
    const csprojPath = findContainingCsprojPath(targetDirUri.fsPath);
    rootNamespace = csprojPath ? ((await tryReadRootNamespace(csprojPath)) ?? basenameWithoutExtension(csprojPath)) : name;
    projectRootDirPath = csprojPath ? path.dirname(csprojPath) : targetDirUri.fsPath;
  }

  const namespace = buildNamespace(rootNamespace, projectRootDirPath, targetDirUri.fsPath);
  const date = new Date().toISOString().slice(0, 10);
  const { content, cursorOffset } = applyCursorTemplate(template, namespace, name, `${name}${extension}`, date);
  const fileUri = vscode.Uri.joinPath(targetDirUri, `${name}${extension}`);

  await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(content));
  provider.refresh();
  const editor = await vscode.window.showTextDocument(fileUri);
  if (cursorOffset !== undefined) {
    const pos = editor.document.positionAt(cursorOffset);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos));
  }
  return fileUri;
}

async function tryReadRootNamespace(projectFile: string): Promise<string | undefined> {
  try {
    return readRootNamespace(await fs.promises.readFile(projectFile, "utf8"), projectFile);
  } catch {
    return undefined;
  }
}

/** Walks up from `startDirPath` to find the nearest containing .csproj file. */
function findContainingCsprojPath(startDirPath: string): string | undefined {
  let dir = startDirPath;
  while (true) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return undefined;
    }
    const csprojName = entries.find(
      (entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === ".csproj",
    )?.name;
    if (csprojName) {
      return path.join(dir, csprojName);
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

export function newClass(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  return createNewCsharpFile(item, provider, {
    templateKey: "templates.class",
    typeName: "class",
    prompt: "Class name",
    placeholder: "MyClass",
    extension: ".cs",
  });
}

export function newInterface(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  return createNewCsharpFile(item, provider, {
    templateKey: "templates.interface",
    typeName: "interface",
    prompt: "Interface name",
    placeholder: "IMyService",
    extension: ".cs",
    initialValue: "I",
  });
}

export function newRecord(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  return createNewCsharpFile(item, provider, {
    templateKey: "templates.record",
    typeName: "record",
    prompt: "Record name",
    placeholder: "MyRecord",
    extension: ".cs",
  });
}

export function newEnum(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  return createNewCsharpFile(item, provider, {
    templateKey: "templates.enum",
    typeName: "enum",
    prompt: "Enum name",
    placeholder: "MyEnum",
    extension: ".cs",
  });
}

export function newStruct(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  return createNewCsharpFile(item, provider, {
    templateKey: "templates.struct",
    typeName: "struct",
    prompt: "Struct name",
    placeholder: "MyStruct",
    extension: ".cs",
  });
}

export function newRazor(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  return createNewCsharpFile(item, provider, {
    templateKey: "templates.razor",
    typeName: "Razor component",
    prompt: "Component name",
    placeholder: "MyComponent",
    extension: ".razor",
    requiresUppercase: true,
  });
}

export async function newFile(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  if (!isNewItemTarget(item)) {
    return;
  }

  const targetDirUri = getTargetDirUri(item);
  const filename = await vscode.window.showInputBox({
    prompt: "File name (with extension)",
    placeHolder: "e.g. appsettings.json",
    validateInput: (value) => validateNewName(value, targetDirUri.fsPath),
  });
  if (!filename) {
    return;
  }

  const fileUri = vscode.Uri.joinPath(targetDirUri, filename);
  await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(""));
  provider.refresh();
  const editor = await vscode.window.showTextDocument(fileUri);
  const pos = editor.document.positionAt(0);
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(new vscode.Range(pos, pos));
}

export async function newFolder(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  if (!isNewItemTarget(item)) {
    return;
  }

  const targetDirUri = getTargetDirUri(item);
  const folderName = await vscode.window.showInputBox({
    prompt: "Folder name",
    validateInput: (value) => validateNewName(value, targetDirUri.fsPath),
  });
  if (!folderName) {
    return;
  }

  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(targetDirUri, folderName));
  provider.refresh();
}

const QUICK_ADD_TEMPLATES: Record<Exclude<QuickAddKind, "empty">, string> = {
  class: "templates.class",
  interface: "templates.interface",
  razor: "templates.razor",
};

/**
 * The folder Quick Add creates into: the clicked or selected tree node (a file's own folder for a
 * file), else the active editor's folder when it belongs to a project, else the startup project,
 * else a project picked from a list.
 */
async function resolveQuickAddFolder(item: unknown): Promise<vscode.Uri | undefined> {
  if (isNewItemTarget(item)) {
    return getTargetDirUri(item);
  }
  if (item instanceof FileTreeItem || item instanceof NestedFileTreeItem) {
    return vscode.Uri.joinPath(item.entry.uri, "..");
  }
  const active = vscode.window.activeTextEditor?.document.uri;
  if (active?.scheme === "file") {
    const dir = path.dirname(active.fsPath);
    if (findContainingCsprojPath(dir)) {
      return vscode.Uri.file(dir);
    }
  }
  const startup = getStartupProjectFsPath();
  if (startup) {
    return projectFromUri(vscode.Uri.file(startup)).rootDir;
  }
  const projects = await findWorkspaceProjects();
  const pick = await vscode.window.showQuickPick(
    projects.map((p) => ({ label: p.name, description: vscode.workspace.asRelativePath(p.uri), project: p })),
    { placeHolder: "Add the new file to which project?" },
  );
  return pick?.project.rootDir;
}

/** Shows `folder` relative to its project, e.g. `App/Services`, for the input box prompt. */
function describeFolder(folder: vscode.Uri): string {
  const csproj = findContainingCsprojPath(folder.fsPath);
  if (!csproj) {
    return vscode.workspace.asRelativePath(folder);
  }
  const relative = path.relative(path.dirname(csproj), folder.fsPath).split(path.sep).join("/");
  return relative ? `${basenameWithoutExtension(csproj)}/${relative}` : basenameWithoutExtension(csproj);
}

/**
 * Quick Add (Shift+F2), like Visual Studio's "Add New File": one input such as
 * `Services/Orders/OrderService.cs` creates the missing folders and the file — a class, an interface
 * for `IName`, a component for `.razor`, an empty file otherwise — and opens it.
 */
export async function quickAdd(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  const folder = await resolveQuickAddFolder(item);
  if (!folder) {
    return;
  }
  const input = await vscode.window.showInputBox({
    title: `Quick Add — in ${describeFolder(folder)}`,
    prompt: "File name, optionally with folders. No extension = .cs class; IName = interface; a trailing / creates folders only.",
    placeHolder: "e.g. OrderService.cs, Models/Order.cs, IOrderRepository, Pages/OrderList.razor, Dto/",
    validateInput: (value) => {
      const plan = planQuickAdd(value);
      if (!plan.ok) {
        return value.trim() ? plan.error : undefined;
      }
      if (plan.file && fs.existsSync(path.join(folder.fsPath, ...plan.folders, plan.file.fileName))) {
        return `${[...plan.folders, plan.file.fileName].join("/")} already exists`;
      }
      return undefined;
    },
  });
  if (!input) {
    return;
  }
  const plan = planQuickAdd(input);
  if (!plan.ok) {
    return;
  }

  const targetDir = plan.folders.length > 0 ? vscode.Uri.joinPath(folder, ...plan.folders) : folder;
  await vscode.workspace.fs.createDirectory(targetDir);
  if (!plan.file) {
    provider.refresh();
    return;
  }
  if (plan.file.kind === "empty") {
    const fileUri = vscode.Uri.joinPath(targetDir, plan.file.fileName);
    await vscode.workspace.fs.writeFile(fileUri, new Uint8Array());
    provider.refresh();
    await vscode.window.showTextDocument(fileUri);
    return;
  }
  const template = resolveTemplate(QUICK_ADD_TEMPLATES[plan.file.kind]);
  if (!template) {
    vscode.window.showErrorMessage(
      `C# Solution Explorer: The ${plan.file.kind} template setting is empty. Restore the default by clicking the reset icon in Settings.`,
    );
    return;
  }
  // Keep the extension's own spelling (.cs/.razor) for the file the template writes.
  await writeCsharpFileFromTemplate(template, targetDir, plan.file.stem, plan.file.fileName.slice(plan.file.stem.length), provider);
}
