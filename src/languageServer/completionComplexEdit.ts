/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Adapted from dotnet/vscode-csharp (MIT), src/lsptoolshost/server/serverCommands.ts
// (`completionComplexEdit`).
//
// Some completions change more than the word being typed: an `override` that also adds a `using`, or
// a member whose snippet needs the caret placed afterwards. Roslyn sends those with the command
// `roslyn.client.completionComplexEdit` instead of a plain text edit; without it VS Code reports
// "command 'roslyn.client.completionComplexEdit' not found" and inserts nothing.

import * as vscode from "vscode";

/** LSP shapes as the server sends them (plain JSON, no vscode prototypes). */
interface LspTextEdit {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  newText: string;
}

/**
 * Applies a completion's edit to the document named by `textDocument`: as a snippet when
 * `isSnippetString`, otherwise as text with the caret moved to `newOffset` (when not negative).
 */
export async function completionComplexEdit(
  textDocument: { uri: string },
  textEdit: LspTextEdit,
  isSnippetString: boolean,
  newOffset: number,
  output: vscode.OutputChannel,
): Promise<void> {
  const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(textDocument.uri, true));
  const editor = isSnippetString || newOffset >= 0 ? await vscode.window.showTextDocument(document) : undefined;
  const { start, end } = textEdit.range;
  const range = document.validateRange(new vscode.Range(start.line, start.character, end.line, end.character));

  // Microsoft's client tries up to three times: the first edit can fail when the completion was
  // committed with a character that itself changes the text (space, `(`).
  for (let attempt = 0; attempt < 3; attempt++) {
    if (isSnippetString && editor) {
      editor.selection = new vscode.Selection(range.start, range.end);
      if (await editor.insertSnippet(new vscode.SnippetString(textEdit.newText))) {
        return;
      }
      continue;
    }
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, range, textEdit.newText);
    if (await vscode.workspace.applyEdit(edit)) {
      if (editor && newOffset >= 0) {
        const caret = document.positionAt(newOffset);
        editor.selections = [new vscode.Selection(caret, caret)];
      }
      return;
    }
  }
  const message = `Could not apply the completion to ${document.uri.fsPath}.`;
  output.appendLine(`[roslyn.client.completionComplexEdit] ${message}`);
  throw new Error(message);
}
