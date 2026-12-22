/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/formatting.integration.test.ts

import * as path from "node:path";
import * as vscode from "vscode";
import { formatDocumentAsync, formatOnTypeAsync, formatRangeAsync } from "./formattingTestHelpers";
import { closeAllEditorsAsync, expectText, openFileInWorkspaceAsync, portedTest, revertActiveFile } from "./integrationHelpers";
import { waitFor } from "../harness";

// Microsoft's suite sets `dotnet.formatting.organizeImportsOnFormat` per group, restarts the server
// and checks before each test that the server process did not change. Here the setting is
// `formatting.sortUsings`, which needs no restart. It is on by default, so runIntegration.ts turns it
// off for this scenario before VS Code starts, and the "enabled" group turns it on around its tests.
// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// afterEach reverts the file.

const NAME = "vscode-csharp: Formatting Tests > Organize imports disabled >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    await openFileInWorkspaceAsync(path.join("src", "app", "Formatting.cs"));
  },
  afterEach: async (): Promise<void> => {
    await revertActiveFile();
    await closeAllEditorsAsync();
  },
};

portedTest(`${NAME} Document formatting formats the entire document`, 60_000, hooks, async () => {
  await formatDocumentAsync();

  const expectedText = [
    "using Options;",
    "using System;",
    "namespace Formatting;",
    "",
    "class DocumentFormatting",
    "{",
    "    public int Property1",
    "    {",
    "        get; set;",
    "    }",
    "",
    "    public void Method1()",
    "    {",
    '        System.Console.Write("");',
    "    }",
    "}",
  ];
  await expectText(vscode.window.activeTextEditor!.document, expectedText);
});

portedTest(`${NAME} Document range formatting formats only the range`, 60_000, hooks, async () => {
  await formatRangeAsync(new vscode.Range(5, 0, 7, 0));

  const expectedText = [
    "using Options;",
    "using System;",
    "namespace Formatting;",
    "class DocumentFormatting",
    "{",
    "    public int Property1",
    "    {",
    "        get; set;",
    "    }",
    "",
    "    public void Method1() {",
    '            System.Console.Write("");',
    "    }",
    "}",
  ];
  await expectText(vscode.window.activeTextEditor!.document, expectedText);
});

portedTest(`${NAME} Document on type formatting formats the typed location`, 60_000, hooks, async () => {
  // The server expects the position to be the position after the inserted character `;`
  await formatOnTypeAsync(new vscode.Position(9, 37), ";");

  const expectedText = [
    "using Options;",
    "using System;",
    "namespace Formatting;",
    "class DocumentFormatting",
    "{",
    "    public int Property1 {",
    "        get; set; }",
    "",
    "    public void Method1() {",
    '        System.Console.Write("");',
    "    }",
    "}",
  ];
  await expectText(vscode.window.activeTextEditor!.document, expectedText);
});

const ENABLED = "vscode-csharp: Formatting Tests > Organize imports enabled >";

const sortUsings = (value: boolean): Thenable<void> =>
  vscode.workspace
    .getConfiguration("csharpSolutionExplorer.languageServer")
    .update("formatting.sortUsings", value, vscode.ConfigurationTarget.Workspace);

const enabledHooks = {
  beforeEach: async (): Promise<void> => {
    await hooks.beforeEach();
    await sortUsings(true);
    // The server reads the setting again on its own time: ask until its edits touch the `using` lines.
    const { uri } = vscode.window.activeTextEditor!.document;
    await waitFor("the server to sort `using` lines", 30_000, async () => {
      const edits = await vscode.commands.executeCommand<vscode.TextEdit[] | undefined>("vscode.executeFormatDocumentProvider", uri, {
        insertSpaces: true,
        tabSize: 4,
      });
      return edits?.some((edit) => edit.range.start.line < 2);
    });
  },
  afterEach: async (): Promise<void> => {
    await sortUsings(false);
    await hooks.afterEach();
  },
};

portedTest(`${ENABLED} Document formatting can organize imports`, 60_000, enabledHooks, async () => {
  await formatDocumentAsync();

  const expectedText = [
    "using System;",
    "using Options;",
    "namespace Formatting;",
    "",
    "class DocumentFormatting",
    "{",
    "    public int Property1",
    "    {",
    "        get; set;",
    "    }",
    "",
    "    public void Method1()",
    "    {",
    '        System.Console.Write("");',
    "    }",
    "}",
  ];
  await expectText(vscode.window.activeTextEditor!.document, expectedText);
});

portedTest(`${ENABLED} Document range formatting does not organize imports`, 60_000, enabledHooks, async () => {
  await formatRangeAsync(new vscode.Range(0, 0, 7, 0));

  const expectedText = [
    "using Options;",
    "using System;",
    "namespace Formatting;",
    "",
    "class DocumentFormatting",
    "{",
    "    public int Property1",
    "    {",
    "        get; set;",
    "    }",
    "",
    "    public void Method1() {",
    '            System.Console.Write("");',
    "    }",
    "}",
  ];
  await expectText(vscode.window.activeTextEditor!.document, expectedText);
});
