/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/codeactions.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  expectText,
  openFileInWorkspaceAsync,
  portedTest,
  revertWorkspaceDocuments,
} from "./integrationHelpers";
import { waitFor } from "../harness";

// Microsoft's afterEach only closes the editors and leaves reverting to afterAll's
// testAssetWorkspace.cleanupWorkspace. Here afterEach does that cleanup's revert part instead
// (revertWorkspaceDocuments), so the fix-all edits to other files do not reach the later tests of
// this run; the asset itself is a fresh copy each run. The "Configure" actions edit the nearest
// .editorconfig, which is the one above the workspace folder (Microsoft's repository root in their
// runs), so afterEach reverts that one too.

const NAME = "vscode-csharp: Code Actions Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    const fileName = path.join("src", "app", "CodeActions.cs");
    await openFileInWorkspaceAsync(fileName);
  },
  afterEach: async (): Promise<void> => {
    for (const document of vscode.workspace.textDocuments) {
      if (document.isDirty && document.uri.scheme === "file" && path.basename(document.fileName) === ".editorconfig") {
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand("workbench.action.files.revert");
      }
    }
    await revertWorkspaceDocuments();
  },
};

portedTest(`${NAME} Lightbulb displays actions`, 120_000, hooks, async () => {
  const actions = await getCodeActions(new vscode.Range(0, 0, 0, 12));
  assert.ok(actions.length >= 3, `${actions.length}`);

  // Verify we have unresolved code actions.
  assert.equal(actions[0].title, "Remove unnecessary usings");
  assert.deepEqual(actions[0].kind, vscode.CodeActionKind.QuickFix);
  assert.equal(actions[0].edit, undefined);
  assert.equal(actions[0].command, undefined);

  assert.equal(actions[1].title, "Fix All: Remove unnecessary usings");
  assert.deepEqual(actions[1].kind, vscode.CodeActionKind.QuickFix);
  assert.equal(actions[1].edit, undefined);
  assert.notEqual(actions[1].command, undefined);

  assert.equal(actions[2].title, "Suppress or configure issues");
  assert.deepEqual(actions[2].kind, vscode.CodeActionKind.QuickFix);
  assert.equal(actions[2].edit, undefined);
  assert.notEqual(actions[2].command, undefined);
});

portedTest(`${NAME} Remove unnecessary usings applied`, 120_000, hooks, async () => {
  const actions = await getCodeActions(new vscode.Range(0, 0, 0, 12), 10);

  assert.equal(actions[0].title, "Remove unnecessary usings");
  assert.notEqual(actions[0].edit, undefined);

  await vscode.workspace.applyEdit(actions[0].edit!);

  await expectText(vscode.window.activeTextEditor!.document, [
    "namespace CodeActionsTests;",
    "",
    "class CodeActions",
    "{",
    "    static void Do() { Method(); }",
    "    static void Method()",
    "    {",
    "        var x = 1;",
    "        Do();",
    "    }",
    "}",
  ]);
});

portedTest(`${NAME} Add accessibility modifiers applied`, 120_000, hooks, async () => {
  const actions = await getCodeActions(new vscode.Range(6, 16, 6, 19), 10);

  const action = actions.find((a) => a.title === "Add accessibility modifiers");

  assert.notEqual(action, undefined);
  assert.notEqual(action!.edit, undefined);

  await vscode.workspace.applyEdit(action!.edit!);

  await expectText(vscode.window.activeTextEditor!.document, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "class CodeActions",
    "{",
    "    private static void Do() { Method(); }",
    "    static void Method()",
    "    {",
    "        var x = 1;",
    "        Do();",
    "    }",
    "}",
  ]);
});

portedTest(`${NAME} Fix all in document`, 120_000, hooks, async () => {
  const action = await getSpecificCodeAction(
    new vscode.Range(6, 16, 6, 19),
    "Fix All: Add accessibility modifiers"
  );

  assert.equal(action.edit, undefined);
  assert.notEqual(action.command, undefined);

  await invokeQuickPickAction(action, /*quickPickIndex: Document*/ 0);

  await expectText(vscode.window.activeTextEditor!.document, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "internal class CodeActions",
    "{",
    "    private static void Do() { Method(); }",
    "    private static void Method()",
    "    {",
    "        var x = 1;",
    "        Do();",
    "    }",
    "}",
  ]);
});

portedTest(`${NAME} Fix all in project`, 120_000, hooks, async () => {
  const action = await getSpecificCodeAction(
    new vscode.Range(6, 16, 6, 19),
    "Fix All: Add accessibility modifiers"
  );

  assert.equal(action.edit, undefined);
  assert.notEqual(action.command, undefined);

  await invokeQuickPickAction(action, /*quickPickIndex: Project*/ 1);

  await expectText(vscode.window.activeTextEditor!.document, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "internal class CodeActions",
    "{",
    "    private static void Do() { Method(); }",
    "    private static void Method()",
    "    {",
    "        var x = 1;",
    "        Do();",
    "    }",
    "}",
  ]);

  const projectFile = vscode.workspace.textDocuments.find((d) => d.fileName.endsWith("CodeActionsInProject.cs"));
  assert.notEqual(projectFile, undefined);
  await expectText(projectFile!, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "internal class CodeActionsInProject",
    "{",
    "}",
  ]);
});

portedTest(`${NAME} Fix all in solution`, 120_000, hooks, async () => {
  const action = await getSpecificCodeAction(
    new vscode.Range(6, 16, 6, 19),
    "Fix All: Add accessibility modifiers"
  );

  assert.equal(action.edit, undefined);
  assert.notEqual(action.command, undefined);

  await invokeQuickPickAction(action, /*quickPickIndex: Solution*/ 2);

  await expectText(vscode.window.activeTextEditor!.document, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "internal class CodeActions",
    "{",
    "    private static void Do() { Method(); }",
    "    private static void Method()",
    "    {",
    "        var x = 1;",
    "        Do();",
    "    }",
    "}",
  ]);

  const currentProjectFile = vscode.workspace.textDocuments.find((d) =>
    d.fileName.endsWith("CodeActionsInProject.cs")
  );
  assert.notEqual(currentProjectFile, undefined);
  await expectText(currentProjectFile!, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "internal class CodeActionsInProject",
    "{",
    "}",
  ]);

  const otherProjectFile = vscode.workspace.textDocuments.find((d) =>
    d.fileName.endsWith("CodeActionsInSolution.cs")
  );
  assert.notEqual(otherProjectFile, undefined);
  await expectText(otherProjectFile!, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "internal class CodeActionsInSolution",
    "{",
    "}",
  ]);
});

portedTest(`${NAME} Nested action`, 120_000, hooks, async () => {
  const action = await getSpecificCodeAction(new vscode.Range(9, 12, 9, 12), "Convert number");

  assert.equal(action.edit, undefined);
  assert.notEqual(action.command, undefined);

  await invokeQuickPickAction(action, /*quickPickIndex: Convert to binary*/ 0);

  await expectText(vscode.window.activeTextEditor!.document, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "class CodeActions",
    "{",
    "    static void Do() { Method(); }",
    "    static void Method()",
    "    {",
    "        var x = 0b1;",
    "        Do();",
    "    }",
    "}",
  ]);
});

portedTest(`${NAME} Suppress warning`, 120_000, hooks, async () => {
  const action = await getSpecificCodeAction(new vscode.Range(9, 12, 9, 12), "Suppress or configure issues");

  assert.equal(action.edit, undefined);
  assert.notEqual(action.command, undefined);

  await invokeQuickPickAction(action, /*quickPickIndex: Suppress CS0219 -> in Source*/ 0);

  await expectText(vscode.window.activeTextEditor!.document, [
    "using System;",
    "",
    "namespace CodeActionsTests;",
    "",
    "class CodeActions",
    "{",
    "    static void Do() { Method(); }",
    "    static void Method()",
    "    {",
    "#pragma warning disable CS0219 // Variable is assigned but its value is never used",
    "        var x = 1;",
    "#pragma warning restore CS0219 // Variable is assigned but its value is never used",
    "        Do();",
    "    }",
    "}",
  ]);
});

portedTest(`${NAME} Configure code style option`, 120_000, hooks, async () => {
  const action = await getSpecificCodeAction(new vscode.Range(6, 16, 6, 19), "Suppress or configure issues");

  assert.equal(action.edit, undefined);
  assert.notEqual(action.command, undefined);

  await invokeQuickPickAction(action, /*quickPickIndex: Configure IDE0040 code style -> never*/ 0);

  const editorConfigFile = vscode.workspace.textDocuments.find((d) => d.fileName.endsWith(".editorconfig"));
  assert.notEqual(editorConfigFile, undefined);
  assert.ok(editorConfigFile!.getText().includes("dotnet_style_require_accessibility_modifiers = never"), editorConfigFile!.getText());
});

portedTest(`${NAME} Configure analyzer severity`, 120_000, hooks, async () => {
  const action = await getSpecificCodeAction(new vscode.Range(6, 16, 6, 19), "Suppress or configure issues");

  assert.equal(action.edit, undefined);
  assert.notEqual(action.command, undefined);

  await invokeQuickPickAction(action, /*quickPickIndex: Configure IDE0040 severity -> None*/ 4);

  const editorConfigFile = vscode.workspace.textDocuments.find((d) => d.fileName.endsWith(".editorconfig"));
  assert.notEqual(editorConfigFile, undefined);
  assert.ok(editorConfigFile!.getText().includes("dotnet_diagnostic.IDE0040.severity = none"), editorConfigFile!.getText());
});

async function getCodeActions(range: vscode.Range, resolveCount: number | undefined = undefined): Promise<vscode.CodeAction[]> {
  const codeActions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
    "vscode.executeCodeActionProvider",
    vscode.window.activeTextEditor!.document.uri,
    range,
    /** kind **/ undefined,
    resolveCount,
  );
  return codeActions;
}

async function getSpecificCodeAction(range: vscode.Range, title: string): Promise<vscode.CodeAction> {
  const codeActions = await getCodeActions(range, 100);
  const action = codeActions.find((action) => action.title === title);
  if (!action) {
    throw new Error(`Code action '${title}' not found in ${codeActions.map((a) => a.title).join(", ")}`);
  }
  return action;
}

async function invokeQuickPickAction(codeAction: vscode.CodeAction, quickPickIndex: number): Promise<void> {
  // Invoke, but do not await the command (the command blocks until a quick pick item is resolved)
  let done = false;
  const promise = Promise.resolve(vscode.commands.executeCommand(codeAction.command!.command, ...codeAction.command!.arguments!)).finally(() => {
    done = true;
  });

  // When the quick pick opens depends on the machine, so select and accept until the command
  // returns (as activeSolution.ts does) instead of once: before the pick is open both are no-ops.
  await waitFor("the quick pick to accept an item", 30_000, async () => {
    // workbench.action.quickOpenSelectNext selects the next quick pick item.
    // It must be called at least once to select the first item.
    for (let i = 0; i <= quickPickIndex; i++) {
      // First call ensures the quick pick is populated with items and the first is selected.
      await vscode.commands.executeCommand("workbench.action.quickOpenSelectNext");
    }

    // Accept the selected item
    await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    return done ? true : undefined;
  });

  // Finally wait for the command to complete.
  await promise;
}
