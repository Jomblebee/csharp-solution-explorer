/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/gotoDefinition.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  closeAllEditorsAsync,
  findRangeOfString,
  navigate,
  openFileInWorkspaceAsync,
  portedTest,
} from "./integrationHelpers";

/**
 * For built-in library references, we can get different metadata results depending on the test project TFM and installed SDKs.
 * When the installed SDK matches the project TFM, we can find the implementation assembly and return decompiled source.
 * When the installed SDK does not match, we will get a reference assembly instead and only have metadata available.
 * This happens as our test project targets the lowest supported TFM, but we test against all supported SDKs to ensure compatibility.
 */
function expectDecompiledOrMetadata(): void {
  const text = vscode.window.activeTextEditor?.document.getText();
  assert.equal(
    text?.includes("// Decompiled with ICSharpCode.Decompiler") || text?.includes("microsoft.netcore.app.ref"),
    true,
  );
}

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run and these tests change no file.

const NAME = "vscode-csharp: Go To Definition Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    await openFileInWorkspaceAsync(path.join("src", "app", "definition.cs"));
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

async function definitionsAt(position: vscode.Position): Promise<vscode.Location[]> {
  return vscode.commands.executeCommand<vscode.Location[]>(
    "vscode.executeDefinitionProvider",
    vscode.window.activeTextEditor!.document.uri,
    position,
  );
}

portedTest(`${NAME} Navigates to definition in same file`, 60_000, hooks, async () => {
  const requestPosition = new vscode.Position(10, 31);
  const definitionList = await definitionsAt(requestPosition);
  assert.equal(definitionList.length, 1);
  assert.ok(definitionList[0].uri.path.includes("definition.cs"), definitionList[0].uri.path);
  assert.deepEqual(definitionList[0].range, new vscode.Range(6, 29, 6, 32));
});

portedTest(`${NAME} Navigates to definition in different file`, 60_000, hooks, async () => {
  const requestPosition = new vscode.Position(16, 19);
  const definitionList = await definitionsAt(requestPosition);
  assert.equal(definitionList.length, 1);
  assert.ok(definitionList[0].uri.path.includes("diagnostics.cs"), definitionList[0].uri.path);
  assert.deepEqual(definitionList[0].range, new vscode.Range(4, 17, 4, 23));

  await navigate(requestPosition, definitionList, "diagnostics.cs");
});

// testIfCSharp in Microsoft's suite: runs without C# Dev Kit, which is this extension's case.
portedTest(`${NAME} Navigates to definition in decompiled source`, 60_000, hooks, async () => {
  await openFileInWorkspaceAsync(path.join("test", "UnitTest1.cs"));

  // Get definitions
  const requestPosition = new vscode.Position(13, 9);
  const definitionList = await definitionsAt(requestPosition);
  assert.equal(definitionList.length, 1);
  const definitionPath = definitionList[0].uri;
  assert.ok(definitionPath.fsPath.includes("FactAttribute.cs"), definitionPath.fsPath);

  // Navigate
  await navigate(requestPosition, definitionList, "FactAttribute.cs");
  assert.ok(vscode.window.activeTextEditor?.document.getText().includes("// Decompiled with ICSharpCode.Decompiler"));
});

// testIfCSharp in Microsoft's suite.
portedTest(`${NAME} Navigates from definition in decompiled source goes to decompiled source`, 60_000, hooks, async () => {
  await openFileInWorkspaceAsync(path.join("test", "UnitTest1.cs"));

  // Get definitions
  const requestPosition = new vscode.Position(13, 9);
  const definitionList = await definitionsAt(requestPosition);
  assert.equal(definitionList.length, 1);
  const definitionPath = definitionList[0].uri;
  assert.ok(definitionPath.fsPath.includes("FactAttribute.cs"), definitionPath.fsPath);

  // Navigate
  await navigate(requestPosition, definitionList, "FactAttribute.cs");
  assert.ok(vscode.window.activeTextEditor?.document.getText().includes("// Decompiled with ICSharpCode.Decompiler"));

  // Get definitions from inside FactAttribute.cs
  // Rather than hardcoding a location, we find the location by searching the document as different SDKs may have different versions of the source.
  const rangeOfDefinition = findRangeOfString(vscode.window.activeTextEditor!, "XunitTestCaseDiscoverer")[0];
  const attributeUsageDefinition = await definitionsAt(rangeOfDefinition.start);

  assert.equal(attributeUsageDefinition.length, 1);
  const attributeDefinitionPath = attributeUsageDefinition[0].uri;
  assert.ok(attributeDefinitionPath.fsPath.includes("XunitTestCaseDiscovererAttribute.cs"), attributeDefinitionPath.fsPath);

  // Navigate
  await navigate(rangeOfDefinition.start, attributeUsageDefinition, "XunitTestCaseDiscovererAttribute.cs");
  assert.ok(vscode.window.activeTextEditor?.document.getText().includes("// Decompiled with ICSharpCode.Decompiler"));
});

// testIfCSharp in Microsoft's suite.
portedTest(`${NAME} Navigates to definition in System`, 60_000, hooks, async () => {
  // Get definitions
  const requestPosition = new vscode.Position(10, 25);
  const definitionList = await definitionsAt(requestPosition);
  assert.equal(definitionList.length, 1);
  const definitionPath = definitionList[0].uri;
  assert.ok(definitionPath.fsPath.includes("Console.cs"), definitionPath.fsPath);

  // Navigate
  await navigate(requestPosition, definitionList, "Console.cs");
  expectDecompiledOrMetadata();
});

portedTest(`${NAME} Navigates to definition from inside metadata`, 60_000, hooks, async () => {
  // Get definitions
  const requestPosition = new vscode.Position(10, 25);
  const definitionList = await definitionsAt(requestPosition);
  assert.equal(definitionList.length, 1);
  const definitionPath = definitionList[0].uri;
  assert.ok(definitionPath.fsPath.includes("Console.cs"), definitionPath.fsPath);

  // Navigate
  await navigate(requestPosition, definitionList, "Console.cs");

  // Get definitions from inside Console.cs
  // Rather than hardcoding a location, we find the location by searching the document as different SDKs may have different versions of the source.
  const rangeOfDefinition = findRangeOfString(vscode.window.activeTextEditor!, "ConsoleColor ForegroundColor")[0];
  const consoleColorDefinition = await definitionsAt(rangeOfDefinition.start);

  assert.equal(consoleColorDefinition.length, 1);
  const consoleColorDefinitionPath = consoleColorDefinition[0].uri;
  assert.ok(consoleColorDefinitionPath.fsPath.includes("ConsoleColor.cs"), consoleColorDefinitionPath.fsPath);

  // Navigate
  await navigate(rangeOfDefinition.start, consoleColorDefinition, "ConsoleColor.cs");
  expectDecompiledOrMetadata();
});

portedTest(`${NAME} Returns multiple definitions for partial types`, 60_000, hooks, async () => {
  const definitionList = await definitionsAt(new vscode.Position(4, 25));
  assert.equal(definitionList.length, 2);
  assert.ok(definitionList[0].uri.path.includes("definition.cs"), definitionList[0].uri.path);
  assert.deepEqual(definitionList[0].range, new vscode.Range(new vscode.Position(4, 25), new vscode.Position(4, 35)));
  assert.ok(definitionList[1].uri.path.includes("definition.cs"), definitionList[1].uri.path);
  assert.deepEqual(definitionList[1].range, new vscode.Range(new vscode.Position(14, 25), new vscode.Position(14, 35)));
});

// Not ported: "Navigates to definition in source link" and "Navigates from definition in source link
// source goes to source link" are testIfDevKit: they need C# Dev Kit's symbol cache, which this
// extension does not use.
