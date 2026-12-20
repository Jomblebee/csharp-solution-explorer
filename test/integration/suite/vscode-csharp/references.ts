/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/references.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { closeAllEditorsAsync, openFileInWorkspaceAsync, portedTest, sortLocations } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run and these tests change no file.

const NAME = "vscode-csharp: Find References Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    await openFileInWorkspaceAsync(path.join("src", "app", "reference.cs"));
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

portedTest(`${NAME} Finds references in same file`, 60_000, hooks, async () => {
  const requestPosition = new vscode.Position(13, 23);
  const referenceList = await getReferences(requestPosition);

  assert.equal(referenceList.length, 2);
  assert.ok(referenceList[0].uri.path.includes("reference.cs"), referenceList[0].uri.path);
  assert.deepEqual(referenceList[0].range, new vscode.Range(6, 20, 6, 23));

  assert.ok(referenceList[1].uri.path.includes("reference.cs"), referenceList[1].uri.path);
  assert.deepEqual(referenceList[1].range, new vscode.Range(13, 22, 13, 25));
});

portedTest(`${NAME} Finds references in other files`, 60_000, hooks, async () => {
  const requestPosition = new vscode.Position(14, 17);
  const referenceList = await getReferences(requestPosition);

  assert.equal(referenceList.length, 2);
  assert.ok(referenceList[0].uri.path.includes("definition.cs"), referenceList[0].uri.path);
  assert.deepEqual(referenceList[0].range, new vscode.Range(4, 25, 4, 35));

  assert.ok(referenceList[1].uri.path.includes("reference.cs"), referenceList[1].uri.path);
  assert.deepEqual(referenceList[1].range, new vscode.Range(14, 17, 14, 27));
});

async function getReferences(position: vscode.Position): Promise<vscode.Location[]> {
  const referenceList = await vscode.commands.executeCommand<vscode.Location[]>(
    "vscode.executeReferenceProvider",
    vscode.window.activeTextEditor!.document.uri,
    position,
  );

  return sortLocations(referenceList);
}
