/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/formatting.integration.test.ts

import * as path from "node:path";
import * as vscode from "vscode";
import { formatDocumentAsync, formatOnTypeAsync, formatRangeAsync } from "./formattingTestHelpers";
import { closeAllEditorsAsync, expectText, openFileInWorkspaceAsync, portedTest, revertActiveFile } from "./integrationHelpers";

// Microsoft's suite sets `dotnet.formatting.organizeImportsOnFormat` per group and restarts the
// server, and checks before each test that the server process did not change. This extension has
// no such setting: it answers Roslyn's workspace/configuration for `dotnet_organize_imports_on_format`
// with null, so the server keeps its default, false, which is also Microsoft's default. So the
// "Organize imports disabled" group is ported as it is, the "enabled" group is not (see below).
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

// Not ported, as they need `organizeImportsOnFormat: true`, which this extension cannot set:
// - "Organize imports enabled > Document formatting can organize imports".
// - "Organize imports enabled > Document range formatting does not organize imports": it checks that
//   the enabled setting leaves range formatting alone, which says nothing while it is off.
