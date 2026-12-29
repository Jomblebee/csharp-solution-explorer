import * as path from "node:path";
import * as vscode from "vscode";
import { basenameWithoutExtension } from "../fsPathUtils.js";
import { SolutionTreeDataProvider } from "../tree/solutionTreeDataProvider.js";
import { parseProjectReferences } from "../parsers/csprojReader.js";
import {
  addProjectReference as addProjectReferenceToCsproj,
  removeProjectReference as removeProjectReferenceFromCsproj,
} from "../parsers/csprojWriter.js";
import { ProjectReferenceTreeItem } from "../tree/treeItems.js";
import { findReferencePath } from "../projectReferenceCycle.js";
import { resolveOwningProjectUri, toPosixRelative } from "../commandUtils.js";
import { findWorkspaceProjects } from "../workspaceProjects.js";
import { decodeUtf8KeepingBom } from "../../shared/utf8.js";

export async function addProjectReference(item: unknown, provider: SolutionTreeDataProvider): Promise<void> {
  const ownerUri = resolveOwningProjectUri(item);
  if (!ownerUri) {
    return;
  }
  const ownerDir = path.dirname(ownerUri.fsPath);
  const ownerText = decodeUtf8KeepingBom(await vscode.workspace.fs.readFile(ownerUri));
  const alreadyReferenced = new Set(
    parseProjectReferences(ownerText).map((ref) => path.resolve(ownerDir, ref.relativePath).toLowerCase()),
  );

  // The active solution's projects, as in Visual Studio's Reference Manager.
  const candidateUris = (await findWorkspaceProjects()).map((project) => project.uri);
  const candidates = candidateUris
    .filter((uri) => uri.fsPath.toLowerCase() !== ownerUri.fsPath.toLowerCase())
    .filter((uri) => !alreadyReferenced.has(uri.fsPath.toLowerCase()))
    .sort((a, b) => basenameWithoutExtension(a.fsPath).localeCompare(basenameWithoutExtension(b.fsPath)));

  if (candidates.length === 0) {
    vscode.window.showInformationMessage("No other projects are available to reference.");
    return;
  }

  const picks = await vscode.window.showQuickPick(
    candidates.map((uri) => ({
      label: basenameWithoutExtension(uri.fsPath),
      description: toPosixRelative(ownerDir, uri.fsPath),
      uri,
    })),
    { canPickMany: true, placeHolder: "Select projects to reference" },
  );
  if (!picks || picks.length === 0) {
    return;
  }

  let updated = ownerText;
  const circular: string[] = [];
  for (const pick of picks) {
    const way = await findReferencePath(pick.uri.fsPath, ownerUri.fsPath, async (fsPath) =>
      decodeUtf8KeepingBom(await vscode.workspace.fs.readFile(vscode.Uri.file(fsPath))),
    );
    if (way) {
      circular.push(way.map(basenameWithoutExtension).join(" → "));
      continue;
    }
    // Write the include in Windows-style backslash form, matching Visual Studio and the samples.
    const includePath = path.relative(ownerDir, pick.uri.fsPath).split(path.sep).join("\\");
    updated = addProjectReferenceToCsproj(updated, includePath);
  }

  if (updated !== ownerText) {
    await vscode.workspace.fs.writeFile(ownerUri, new TextEncoder().encode(updated));
    provider.refresh();
  }
  if (circular.length > 0) {
    // The start has to say it all: VS Code cuts a notification to one line until it is expanded.
    void vscode.window.showErrorMessage(
      `Reference not added, it would be circular: ${circular.join("; ")} already exists.`,
    );
  }
}

export async function removeProjectReference(
  item: ProjectReferenceTreeItem,
  provider: SolutionTreeDataProvider,
): Promise<void> {
  const confirmation = await vscode.window.showWarningMessage(
    `Remove the reference to '${item.info.name}'? The referenced project's files are kept on disk.`,
    { modal: true },
    "Remove",
  );
  if (confirmation !== "Remove") {
    return;
  }

  const ownerUri = item.info.ownerUri;
  const text = decodeUtf8KeepingBom(await vscode.workspace.fs.readFile(ownerUri));
  const updated = removeProjectReferenceFromCsproj(text, item.info.includePath);

  await vscode.workspace.fs.writeFile(ownerUri, new TextEncoder().encode(updated));
  provider.refresh();
}
