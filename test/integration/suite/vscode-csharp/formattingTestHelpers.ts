/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/formattingTestHelpers.ts

import * as assert from "node:assert/strict";
import * as vscode from "vscode";

export async function formatDocumentAsync(): Promise<void> {
  const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
    "vscode.executeFormatDocumentProvider",
    vscode.window.activeTextEditor!.document.uri,
    {
      insertSpaces: true,
      tabSize: 4,
    },
  );

  await applyEditsAsync(edits);
}

export async function formatRangeAsync(range: vscode.Range): Promise<void> {
  const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
    "vscode.executeFormatRangeProvider",
    vscode.window.activeTextEditor!.document.uri,
    range,
    {
      insertSpaces: true,
      tabSize: 4,
    },
  );

  await applyEditsAsync(edits);
}

export async function formatOnTypeAsync(position: vscode.Position, character: string): Promise<void> {
  const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
    "vscode.executeFormatOnTypeProvider",
    vscode.window.activeTextEditor!.document.uri,
    position,
    character,
    {
      insertSpaces: true,
      tabSize: 4,
    },
  );

  await applyEditsAsync(edits);
}

async function applyEditsAsync(edits: vscode.TextEdit[]): Promise<void> {
  assert.notEqual(edits, undefined);

  const workspaceEdit: vscode.WorkspaceEdit = new vscode.WorkspaceEdit();
  workspaceEdit.set(vscode.window.activeTextEditor!.document.uri, edits);
  const succeeded = await vscode.workspace.applyEdit(workspaceEdit);
  assert.equal(succeeded, true);
}
