/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/codelens.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import type * as lsp from "vscode-languageclient";
import * as vscode from "vscode";
import { closeAllEditorsAsync, getCodeLensesAsync, openFileInWorkspaceAsync, portedTest } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run and these tests change no file.

const NAME = "vscode-csharp: CodeLens Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    const fileName = path.join("src", "app", "reference.cs");
    await openFileInWorkspaceAsync(fileName);
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

portedTest(`${NAME} CodeLens references are displayed`, 60_000, hooks, async () => {
  const codeLenses = await getCodeLensesAsync();
  assert.equal(codeLenses.length, 4);

  const fooPosition: lsp.Position = { line: 4, character: 17 };
  const fooRange = new vscode.Range(
    new vscode.Position(fooPosition.line, fooPosition.character),
    new vscode.Position(fooPosition.line, fooPosition.character + 3),
  );

  const fooBazPosition: lsp.Position = { line: 6, character: 20 };
  const fooBazRange = new vscode.Range(
    new vscode.Position(fooBazPosition.line, fooBazPosition.character),
    new vscode.Position(fooBazPosition.line, fooBazPosition.character + 3),
  );

  const barPosition: lsp.Position = { line: 9, character: 17 };
  const barRange = new vscode.Range(
    new vscode.Position(barPosition.line, barPosition.character),
    new vscode.Position(barPosition.line, barPosition.character + 3),
  );

  const barBarPosition: lsp.Position = { line: 11, character: 15 };
  const barBarRange = new vscode.Range(
    new vscode.Position(barBarPosition.line, barBarPosition.character),
    new vscode.Position(barBarPosition.line, barBarPosition.character + 3),
  );

  // Foo references
  assert.equal(codeLenses[0].command?.command, "roslyn.client.peekReferences");
  assert.equal(codeLenses[0].command?.title, "1 reference");
  assert.deepEqual(codeLenses[0].command?.arguments![1], fooPosition);
  assert.deepEqual(codeLenses[0].range, fooRange);

  // For.Baz references
  assert.equal(codeLenses[1].command?.command, "roslyn.client.peekReferences");
  assert.equal(codeLenses[1].command?.title, "1 reference");
  assert.deepEqual(codeLenses[1].command?.arguments![1], fooBazPosition);
  assert.deepEqual(codeLenses[1].range, fooBazRange);

  // Bar references
  assert.equal(codeLenses[2].command?.command, "roslyn.client.peekReferences");
  assert.equal(codeLenses[2].command?.title, "1 reference");
  assert.deepEqual(codeLenses[2].command?.arguments![1], barPosition);
  assert.deepEqual(codeLenses[2].range, barRange);

  // Bar.Bar references
  assert.equal(codeLenses[3].command?.command, "roslyn.client.peekReferences");
  assert.equal(codeLenses[3].command?.title, "0 references");
  assert.deepEqual(codeLenses[3].command?.arguments![1], barBarPosition);
  assert.deepEqual(codeLenses[3].range, barBarRange);
});

portedTest(`${NAME} CodeLens references selected`, 60_000, hooks, async () => {
  const codeLenses = await getCodeLensesAsync();
  const peekCommand = codeLenses[0].command!;

  // There's no way to directly test that the peek window correctly opens, so just assert that nothing threw an error.
  assert.equal(
    await vscode.commands.executeCommand<void>(peekCommand.command, peekCommand.arguments![0], peekCommand.arguments![1]),
    undefined,
  );
});
