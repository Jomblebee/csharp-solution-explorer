/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/gotoImplementation.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { closeAllEditorsAsync, openFileInWorkspaceAsync, portedTest, sortLocations } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run and these tests change no file.

const NAME = "vscode-csharp: Go To Implementation Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    await openFileInWorkspaceAsync(path.join("src", "app", "implementation.cs"));
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

portedTest(`${NAME} Finds implementations`, 60_000, hooks, async () => {
  const requestPosition = new vscode.Position(4, 22);
  const implementationList = await getImplementations(requestPosition);

  assert.equal(implementationList.length, 2);

  assert.ok(implementationList[0].uri.path.includes("BaseClassImplementation.cs"), implementationList[0].uri.path);
  assert.deepEqual(implementationList[0].range, new vscode.Range(2, 17, 2, 17));

  assert.ok(implementationList[1].uri.path.includes("implementation.cs"), implementationList[1].uri.path);
  assert.deepEqual(implementationList[1].range, new vscode.Range(5, 17, 5, 17));
});

async function getImplementations(position: vscode.Position): Promise<vscode.Location[]> {
  const implementationList = await vscode.commands.executeCommand<vscode.Location[]>(
    "vscode.executeImplementationProvider",
    vscode.window.activeTextEditor!.document.uri,
    position,
  );

  return sortLocations(implementationList);
}
