/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/formattingEditorConfig.integration.test.ts

import * as path from "node:path";
import * as vscode from "vscode";
import { formatDocumentAsync, formatOnTypeAsync, formatRangeAsync } from "./formattingTestHelpers";
import { closeAllEditorsAsync, expectText, openFileInWorkspaceAsync, portedTest } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// closing the editor discards the formatting edits (no save prompt in extension tests).

const NAME = "vscode-csharp: Formatting With EditorConfig Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    await openFileInWorkspaceAsync(path.join("src", "app", "folderWithEditorConfig", "FormattingWithEditorConfig.cs"));
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

portedTest(`${NAME} Document formatting respects editorconfig`, 60_000, hooks, async () => {
  await formatDocumentAsync();

  const expectedText = [
    "namespace Formatting;",
    "",
    "class DocumentFormattingWithEditorConfig {",
    "    public int Property1 {",
    "        get; set;",
    "    }",
    "",
    "    public void Method1() {",
    "        if (true) {",
    "        }",
    "    }",
    "}",
  ];
  await expectText(vscode.window.activeTextEditor!.document, expectedText);
});

portedTest(`${NAME} Document range formatting respects editorconfig`, 60_000, hooks, async () => {
  await formatRangeAsync(new vscode.Range(3, 0, 6, 0));

  const expectedText = [
    "namespace Formatting;",
    "class DocumentFormattingWithEditorConfig",
    "{",
    "    public int Property1 {",
    "        get; set;",
    "    }",
    "",
    "    public void Method1()",
    "    {",
    "        if (true)",
    "        {",
    "        }",
    "    }",
    "}",
  ];
  await expectText(vscode.window.activeTextEditor!.document, expectedText);
});

portedTest(`${NAME} Document on type formatting respects editorconfig`, 60_000, hooks, async () => {
  // The server expects the position to be the position after the inserted character `}`
  await formatOnTypeAsync(new vscode.Position(12, 9), "}");

  const expectedText = [
    "namespace Formatting;",
    "class DocumentFormattingWithEditorConfig",
    "{",
    "    public int Property1",
    "    {",
    "        get; set;",
    "    }",
    "",
    "    public void Method1()",
    "    {",
    "        if (true) {",
    "        }",
    "    }",
    "}",
  ];
  await expectText(vscode.window.activeTextEditor!.document, expectedText);
});
