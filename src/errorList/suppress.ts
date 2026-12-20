// The Error List's "Suppress" and "Set Severity", as in Visual Studio. Both come from the C#
// language server, as in Visual Studio: its "Suppress or configure issues" code actions write the
// `#pragma` lines, the `[assembly: SuppressMessage(...)]` attribute in GlobalSuppressions.cs, or the
// rule's severity in .editorconfig. When the server offers no suppression (a build entry of a file it
// has not loaded yet, or Microsoft's C# extension serving the files), "In Source" writes the two
// `#pragma` lines itself; the rest needs the server.

import * as vscode from "vscode";
import { ErrorListEntry, pragmaLines } from "./errorListEntries.js";

interface NestedAction {
  title: string;
  data: { CodeActionPath?: string[] };
}

export type Suppression = "source" | "file";
export type RuleSeverity = "None" | "Silent" | "Suggestion" | "Warning" | "Error";

export async function suppress(entry: ErrorListEntry, where: Suppression): Promise<void> {
  const leaf = where === "source" ? /^in source$/i : /suppression file/i;
  const found = await findNested(entry, (steps) => steps.some((step) => /^suppress /i.test(step)) && leaf.test(steps[steps.length - 1]));
  if (found.action && (await apply(found.action))) {
    return;
  }
  if (where === "source") {
    await writePragma(entry);
    return;
  }
  void vscode.window.showWarningMessage(
    found.serverAnswered
      ? `The C# language server offers no suppression file for ${entry.code}; suppress it in source instead.`
      : `Suppressing ${entry.code} in a suppression file needs the C# language server to have loaded ${entry.file}. Try again in a moment, or suppress it in source.`,
  );
}

/** Visual Studio's "Set Severity": the rule's severity in .editorconfig, written by the language server. */
export async function setSeverity(entry: ErrorListEntry, severity: RuleSeverity): Promise<void> {
  const found = await findNested(
    entry,
    (steps) => steps.some((step) => /^configure .* severity$/i.test(step)) && steps[steps.length - 1].toLowerCase() === severity.toLowerCase(),
  );
  if (found.action && (await apply(found.action))) {
    return;
  }
  void vscode.window.showWarningMessage(
    found.serverAnswered
      ? `The C# language server offers no severity setting for ${entry.code}.`
      : `Setting the severity of ${entry.code} needs the C# language server to have loaded ${entry.file}. Try again in a moment.`,
  );
}

/**
 * The language server's sub-action of "Suppress or configure issues" for the entry whose
 * breadcrumb (`CodeActionPath`, e.g. "Suppress or configure issues > Suppress CS0168 > in Source")
 * names the entry's code and passes `matches`. Fix-all variants are skipped. `serverAnswered` tells
 * a server that offered the group without this action from one that offered nothing.
 */
async function findNested(
  entry: ErrorListEntry,
  matches: (steps: string[]) => boolean,
): Promise<{ action?: NestedAction; serverAnswered: boolean }> {
  const position = new vscode.Position(entry.line - 1, entry.column - 1);
  let actions: (vscode.CodeAction | vscode.Command)[] | undefined;
  try {
    actions = await vscode.commands.executeCommand<(vscode.CodeAction | vscode.Command)[]>(
      "vscode.executeCodeActionProvider",
      vscode.Uri.parse(entry.uri),
      new vscode.Range(position, position),
    );
  } catch {
    return { serverAnswered: false };
  }
  let serverAnswered = false;
  for (const action of actions ?? []) {
    // A CodeAction carries its command; a bare Command is one.
    const command = typeof action.command === "object" ? action.command : (action as vscode.Command);
    if (command?.command !== "roslyn.client.nestedCodeAction") {
      continue;
    }
    serverAnswered = true;
    const nested = (command.arguments?.[0] as { NestedCodeActions?: NestedAction[] } | undefined)?.NestedCodeActions ?? [];
    const match = nested.find((candidate) => {
      const steps = (candidate.data.CodeActionPath ?? [candidate.title]).map((step) => step.trim());
      return !/^fix all/i.test(candidate.title) && steps.some((step) => step.includes(entry.code)) && matches(steps);
    });
    if (match) {
      return { action: match, serverAnswered };
    }
  }
  return { serverAnswered };
}

async function apply(action: NestedAction): Promise<boolean> {
  return vscode.commands.executeCommand<boolean>("csharpSolutionExplorer.internal.applyNestedCodeAction", action).then(
    (result) => result === true,
    () => false,
  );
}

async function writePragma(entry: ErrorListEntry): Promise<void> {
  const uri = vscode.Uri.parse(entry.uri);
  const document = await vscode.workspace.openTextDocument(uri);
  const line = entry.line - 1;
  if (line < 0 || line >= document.lineCount) {
    return;
  }
  const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const { disable, restore } = pragmaLines(entry.code);
  const edit = new vscode.WorkspaceEdit();
  edit.insert(uri, new vscode.Position(line, 0), disable + eol);
  edit.insert(uri, document.lineAt(line).range.end, eol + restore);
  await vscode.workspace.applyEdit(edit);
}
