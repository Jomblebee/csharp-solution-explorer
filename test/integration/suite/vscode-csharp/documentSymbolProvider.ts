/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/documentSymbolProvider.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { closeAllEditorsAsync, openFileInWorkspaceAsync, portedTest } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run.

const NAME = "vscode-csharp: Document Symbol Tests >";

let fileUri: vscode.Uri;
const hooks = {
  beforeEach: async (): Promise<void> => {
    const relativePath = path.join("src", "app", "documentSymbols.cs");
    fileUri = await openFileInWorkspaceAsync(relativePath);
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

portedTest(`${NAME} Returns all elements`, 60_000, hooks, async () => {
  const symbols = await GetDocumentSymbols(fileUri);

  assert.equal(symbols.length, 1);

  // Namespace Test
  assert.equal(symbols[0].name, "Test");
  assert.equal(symbols[0].kind, vscode.SymbolKind.Namespace);
  assert.equal(symbols[0].children.length, 5);

  const namespaceChildren = symbols[0].children;

  // Class C
  assert.equal(namespaceChildren[0].name, "C");
  assert.equal(namespaceChildren[0].kind, vscode.SymbolKind.Class);
  // The range is the entire class, but the selection range is the class name
  assert.deepEqual(namespaceChildren[0].range, new vscode.Range(new vscode.Position(4, 4), new vscode.Position(37, 5)));
  assert.deepEqual(
    namespaceChildren[0].selectionRange,
    new vscode.Range(new vscode.Position(4, 10), new vscode.Position(4, 11)),
  );
  assert.equal(namespaceChildren[0].children.length, 18);

  // Field _f
  assert.equal(namespaceChildren[0].children[0].name, "_f : int");
  assert.equal(namespaceChildren[0].children[0].kind, vscode.SymbolKind.Field);

  // Ctor
  assert.equal(namespaceChildren[0].children[3].name, "C()");
  assert.equal(namespaceChildren[0].children[3].kind, vscode.SymbolKind.Method);

  // Finalize
  assert.equal(namespaceChildren[0].children[4].name, "~C()");
  assert.equal(namespaceChildren[0].children[4].kind, vscode.SymbolKind.Method);

  // Method M1
  assert.equal(namespaceChildren[0].children[5].name, "M1(int, string, object[]) : void");
  assert.equal(namespaceChildren[0].children[5].detail, "M1(int, string, object[]) : void");
  assert.equal(namespaceChildren[0].children[5].kind, vscode.SymbolKind.Method);

  // Property P1
  assert.equal(namespaceChildren[0].children[6].name, "P1 : int");
  assert.equal(namespaceChildren[0].children[6].kind, vscode.SymbolKind.Property);

  // EventHandler E1
  assert.equal(namespaceChildren[0].children[10].name, "E1 : EventHandler");
  assert.equal(namespaceChildren[0].children[10].kind, vscode.SymbolKind.Event);

  // operator !=
  assert.equal(namespaceChildren[0].children[15].name, "operator !=(C, int) : bool");
  assert.equal(namespaceChildren[0].children[15].detail, "operator !=(C, int) : bool");
  assert.equal(namespaceChildren[0].children[15].kind, vscode.SymbolKind.Operator);

  // implicit operator C(int)
  assert.equal(namespaceChildren[0].children[16].name, "implicit operator C(int)");
  assert.equal(namespaceChildren[0].children[16].detail, "implicit operator C(int)");
  assert.equal(namespaceChildren[0].children[16].kind, vscode.SymbolKind.Operator);

  // explicit operator int(C)
  assert.equal(namespaceChildren[0].children[17].name, "explicit operator int(C)");
  assert.equal(namespaceChildren[0].children[17].detail, "explicit operator int(C)");
  assert.equal(namespaceChildren[0].children[17].kind, vscode.SymbolKind.Operator);

  // Struct S
  assert.equal(namespaceChildren[1].name, "S");
  assert.equal(namespaceChildren[1].kind, vscode.SymbolKind.Struct);

  // Interface I
  assert.equal(namespaceChildren[2].name, "I");
  assert.equal(namespaceChildren[2].kind, vscode.SymbolKind.Interface);

  // Delegate D
  assert.equal(namespaceChildren[3].name, "D() : void");
  assert.equal(namespaceChildren[3].kind, vscode.SymbolKind.Method);

  // Enum E
  assert.equal(namespaceChildren[4].name, "E");
  assert.equal(namespaceChildren[4].kind, vscode.SymbolKind.Enum);
});

async function GetDocumentSymbols(fileUri: vscode.Uri): Promise<vscode.DocumentSymbol[]> {
  return vscode.commands.executeCommand<vscode.DocumentSymbol[]>("vscode.executeDocumentSymbolProvider", fileUri);
}
