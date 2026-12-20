/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/completion.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  closeAllEditorsAsync,
  getCompletionsAsync,
  openFileInWorkspaceAsync,
  portedTest,
  skippedPortedTest,
} from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run.

const NAME = "vscode-csharp: Completion Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    const fileName = path.join("src", "app", "completion.cs");
    await openFileInWorkspaceAsync(fileName);
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

portedTest(`${NAME} Returns completion items`, 60_000, hooks, async () => {
  const completionList = await getCompletionsAsync(new vscode.Position(8, 12), undefined, 10);
  assert.ok(completionList.items.length > 0);
  assert.ok(completionList.items.map((item) => item.label).includes("Console"));
});

portedTest(`${NAME} Resolve adds documentation`, 60_000, hooks, async () => {
  const completionList = await getCompletionsAsync(new vscode.Position(8, 12), undefined, 10);
  const documentation = completionList.items.slice(0, 10).filter((item) => item.documentation);
  assert.equal(documentation.length, 10);
});

// FINDING: this extension registers no `roslyn.client.completionComplexEdit` command (Microsoft's:
// src/lsptoolshost/server/serverCommands.ts). Roslyn attaches it to completions whose edit is more
// than a text replacement, such as an override that also adds a using, so accepting one in the
// editor fails. Ported and run once: the completion item was found with that command, and
// executing it failed with "command 'roslyn.client.completionComplexEdit' not found".
skippedPortedTest(
  `${NAME} Override completion is applied`,
  "FINDING: command roslyn.client.completionComplexEdit is not registered",
  hooks,
  async () => {
    const completionList = await getCompletionsAsync(new vscode.Position(12, 24), " ", 10);
    assert.ok(completionList.items.length > 0);
    const methodOverrideItem = completionList.items.find((item) => item.label === "Method(singleCsproj2.NeedsImport n)");

    if (!methodOverrideItem) {
      throw new Error(completionList.items.reduce((acc, item) => acc + String(typeof item.label === "string" ? item.label : item.label.label) + "\n", ""));
    }

    assert.notEqual(methodOverrideItem, undefined);
    assert.equal(methodOverrideItem.kind, vscode.CompletionItemKind.Method);
    assert.notEqual(methodOverrideItem.command, undefined);
    assert.equal(methodOverrideItem.command!.command, "roslyn.client.completionComplexEdit");

    await vscode.commands.executeCommand(
      methodOverrideItem.command!.command,
      methodOverrideItem.command!.arguments![0],
      methodOverrideItem.command!.arguments![1],
      methodOverrideItem.command!.arguments![2],
      methodOverrideItem.command!.arguments![3],
    );

    const usingLine = vscode.window.activeTextEditor!.document.lineAt(1).text;
    const methodOverrideLine = vscode.window.activeTextEditor!.document.lineAt(13).text;
    const methodOverrideImplLine = vscode.window.activeTextEditor!.document.lineAt(15).text;
    assert.ok(usingLine.includes("using singleCsproj2;"), usingLine);
    assert.ok(methodOverrideLine.includes("override void Method(NeedsImport n)"), methodOverrideLine);
    assert.ok(methodOverrideImplLine.includes("base.Method(n);"), methodOverrideImplLine);
  },
);
