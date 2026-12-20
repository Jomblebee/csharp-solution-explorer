/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/signatureHelp.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { closeAllEditorsAsync, openFileInWorkspaceAsync, portedTest } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run.

const NAME = "vscode-csharp: Signature Help Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    await openFileInWorkspaceAsync(path.join("src", "app", "sigHelp.cs"));
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

portedTest(`${NAME} Includes label when no documentation`, 60_000, hooks, async () => {
  const signatureHelp = await getSignatureHelp(new vscode.Position(19, 24));
  assert.equal(signatureHelp.signatures[0].label, `void sigHelp.noDocMethod()`);
  assert.equal(signatureHelp.signatures[0].documentation, undefined);
});

portedTest(`${NAME} Includes method and parameter documentation`, 60_000, hooks, async () => {
  const signatureHelp = await getSignatureHelp(new vscode.Position(18, 19));
  assert.equal(signatureHelp.signatures[0].label, `void sigHelp.DoWork(int Int1, float Float1, double Double1)`);
  assert.equal(signatureHelp.signatures[0].documentation, `DoWork is some method.`);

  assert.equal(signatureHelp.signatures[0].parameters[0].label, `Int1`);
  assert.equal(signatureHelp.signatures[0].parameters[1].label, `Float1`);

  assert.equal(signatureHelp.signatures[0].parameters[0].documentation as string, `Used to indicate status.`);
  assert.equal(signatureHelp.signatures[0].parameters[1].documentation as string, `Used to specify context.`);
});

portedTest(`${NAME} Identifies active parameter if there is no comma`, 60_000, hooks, async () => {
  const signatureHelp = await getSignatureHelp(new vscode.Position(18, 19));
  assert.equal(signatureHelp.signatures[0].parameters[signatureHelp.activeParameter].label, `Int1`);
});

portedTest(`${NAME} Identifies active parameter based on comma`, 60_000, hooks, async () => {
  const signatureHelp = await getSignatureHelp(new vscode.Position(18, 21));
  assert.equal(signatureHelp.signatures[0].parameters[signatureHelp.activeParameter].label, `Float1`);
});

portedTest(`${NAME} Identifies active parameter based on comma for multiple commas`, 60_000, hooks, async () => {
  const signatureHelp = await getSignatureHelp(new vscode.Position(18, 28));
  assert.equal(signatureHelp.signatures[0].parameters[signatureHelp.activeParameter].label, `Double1`);
});

portedTest(`${NAME} Uses inner documentation from inside nested method call`, 60_000, hooks, async () => {
  const signatureHelp = await getSignatureHelp(new vscode.Position(20, 24));
  assert.equal(signatureHelp.signatures[0].label, `string sigHelp.Inner()`);
  assert.equal(signatureHelp.signatures[0].documentation, `Inner`);
});

portedTest(`${NAME} Uses outer documentation from outside nested method call`, 60_000, hooks, async () => {
  const signatureHelp = await getSignatureHelp(new vscode.Position(20, 18));
  assert.equal(signatureHelp.signatures[0].label, `string sigHelp.Outer(string s)`);
  assert.equal(signatureHelp.signatures[0].documentation, `Outer`);
});

async function getSignatureHelp(position: vscode.Position): Promise<vscode.SignatureHelp> {
  return vscode.commands.executeCommand<vscode.SignatureHelp>(
    "vscode.executeSignatureHelpProvider",
    vscode.window.activeTextEditor!.document.uri,
    position,
  );
}
