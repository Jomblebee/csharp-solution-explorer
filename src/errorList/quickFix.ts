// The Error List's "Quick Fix…": the language server's fixes for an entry's location, picked from a
// list and applied without going to the editor first. The "Suppress or configure issues" group is
// left out: the Error List has its own Suppress and Set Severity.

import * as vscode from "vscode";
import { ErrorListEntry } from "./errorListEntries.js";

/** How many actions VS Code resolves up front, so their edits are there to apply. */
const RESOLVE_COUNT = 50;

type Fix = { title: string; action: vscode.CodeAction | vscode.Command };

/** The fixes the language server offers at the entry's location, without its suppress and configure group. */
export async function quickFixesFor(entry: ErrorListEntry): Promise<Fix[]> {
  const uri = vscode.Uri.parse(entry.uri);
  const position = new vscode.Position(entry.line - 1, entry.column - 1);
  const actions = await vscode.commands
    .executeCommand<(vscode.CodeAction | vscode.Command)[]>(
      "vscode.executeCodeActionProvider",
      uri,
      new vscode.Range(position, position),
      vscode.CodeActionKind.QuickFix.value,
      RESOLVE_COUNT,
    )
    .then(
      (result) => result ?? [],
      () => [],
    );
  return actions.map((action) => ({ title: action.title, action })).filter(({ title }) => !/^suppress or configure issues/i.test(title));
}

/** Picks one of the entry's fixes and applies it; `pick` stands in for the user in tests. */
export async function quickFix(entry: ErrorListEntry, pick?: (titles: string[]) => string | undefined): Promise<void> {
  const fixes = await quickFixesFor(entry);
  if (fixes.length === 0) {
    void vscode.window.showInformationMessage(`No quick fix is offered for ${entry.code || "this entry"} here.`);
    return;
  }
  const picked = pick
    ? fixes.map((fix) => ({ label: fix.title, fix })).find((item) => item.label === pick(fixes.map((fix) => fix.title)))
    : await vscode.window.showQuickPick(
        fixes.map((fix) => ({ label: fix.title, fix })),
        { placeHolder: `Quick fix for ${entry.code ? `${entry.code}: ` : ""}${entry.description}` },
      );
  if (!picked) {
    return;
  }
  const { action } = picked.fix;
  if (typeof action.command === "string") {
    // A bare Command.
    const command = action as vscode.Command;
    await vscode.commands.executeCommand(command.command, ...(command.arguments ?? []));
    return;
  }
  const codeAction = action as vscode.CodeAction;
  if (codeAction.edit) {
    await vscode.workspace.applyEdit(codeAction.edit);
  }
  if (codeAction.command) {
    await vscode.commands.executeCommand(codeAction.command.command, ...(codeAction.command.arguments ?? []));
  }
}
