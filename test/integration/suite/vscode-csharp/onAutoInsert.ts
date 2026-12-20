/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/onAutoInsert.integration.test.ts

import * as assert from "node:assert/strict";
import { EOL } from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  closeAllEditorsAsync,
  openFileInWorkspaceAsync,
  revertActiveFile,
  skippedPortedTest,
  waitForExpectedResult,
} from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// afterEach reverts the file.

const NAME = "vscode-csharp: OnAutoInsert Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    await openFileInWorkspaceAsync(path.join("src", "app", "DocComments.cs"));
  },
  afterEach: async (): Promise<void> => {
    await revertActiveFile();
    await closeAllEditorsAsync();
  },
};

// FINDING: this extension's client has no onAutoInsert feature. Microsoft's client sends
// textDocument/_vs_onAutoInsert after a typed `/` or newline and applies the returned edit
// (src/lsptoolshost/autoInsert/onAutoInsertFeature.ts); ours never sends it (no match for
// "onAutoInsert" in src/), so typing `///` above a method inserts no doc-comment skeleton and Enter
// neither continues a `///` comment nor fixes the braces. Ported and run once: all four failed
// after their 10 s poll with the buffer unchanged apart from the typed character (e.g. line 3 stays
// `    ///` with no `<summary>`). Skipped until the feature exists.
const ON_AUTO_INSERT_MISSING = "FINDING: no textDocument/_vs_onAutoInsert support in this extension's client";
const register = (
  name: string,
  _timeoutMs: number,
  hooks: { beforeEach?: () => Promise<void>; afterEach?: () => Promise<void> },
  run: () => Promise<void>,
): void => skippedPortedTest(name, ON_AUTO_INSERT_MISSING, hooks, run);

register(`${NAME} Triple slash inserts doc comment snippet`, 60_000, hooks, async () => {
  await vscode.window.activeTextEditor!.edit((editBuilder) => {
    editBuilder.insert(new vscode.Position(2, 6), "/");
  });

  // OnAutoInsert is triggered by the change event but completes asynchronously, so wait for the buffer to be updated.

  await waitForExpectedResult<string | undefined>(
    async () => vscode.window.activeTextEditor?.document.getText(),
    10000,
    100,
    (input) => {
      const text = normalizeNewlines(input) ?? "";
      assert.ok(
        text.includes(
          '/// <summary>\n    /// \n    /// </summary>\n    /// <param name="param1"></param>\n    /// <param name="param2"></param>\n    /// <returns></returns>',
        ),
        text,
      );
    },
  );
});

register(`${NAME} Enter in comment inserts triple-slashes preceding`, 60_000, hooks, async () => {
  await vscode.window.activeTextEditor!.edit((editBuilder) => {
    editBuilder.insert(new vscode.Position(8, 17), "\n");
  });

  // OnAutoInsert is triggered by the change event but completes asynchronously, so wait for the buffer to be updated.

  await waitForExpectedResult<string | undefined>(
    async () => vscode.window.activeTextEditor?.document.getText(),
    10000,
    100,
    (input) => {
      const text = normalizeNewlines(input) ?? "";
      assert.ok(text.includes("/// <summary>\n    /// \n\n    /// </summary>\n    void M2() {}"), text);
    },
  );
});

register(`${NAME} Enter inside braces fixes brace lines`, 60_000, hooks, async () => {
  await vscode.window.activeTextEditor!.edit((editBuilder) => {
    editBuilder.insert(new vscode.Position(11, 15), "\n");
  });

  // OnAutoInsert is triggered by the change event but completes asynchronously, so wait for the buffer to be updated.

  const expectedLines = [
    "class DocComments",
    "{",
    "    //",
    "    string M(int param1, string param2)",
    "    {",
    "        return null;",
    "    }",
    "",
    "    /// <summary>",
    "",
    "    /// </summary>",
    "    void M2()",
    "    {",
    "        ",
    "    }",
    "}",
    "",
  ];

  await waitForExpectedResult<string | undefined>(
    async () => vscode.window.activeTextEditor?.document.getText(),
    10000,
    100,
    (input) => {
      assert.equal(input, expectedLines.join(EOL));
    },
  );
});

register(`${NAME} Enter inside braces respects language-specific tabSize`, 60_000, hooks, async () => {
  // Set global tabSize to 2 and C# tabSize to 4
  const globalConfig = vscode.workspace.getConfiguration("editor");
  const csharpConfig = vscode.workspace.getConfiguration("editor", {
    languageId: "csharp",
    uri: vscode.window.activeTextEditor!.document.uri,
  });

  const originalGlobalTabSize = globalConfig.get("tabSize");
  const originalCsharpTabSize = csharpConfig.get("tabSize");

  try {
    // Turn off detect indentation to ensure it consistently uses the settings.
    await globalConfig.update("detectIndentation", false, vscode.ConfigurationTarget.Global);

    // Customize tab sizes
    await globalConfig.update("tabSize", 4, vscode.ConfigurationTarget.Global);
    await csharpConfig.update("tabSize", 2, vscode.ConfigurationTarget.Global);

    await vscode.window.activeTextEditor!.edit((editBuilder) => {
      editBuilder.insert(new vscode.Position(11, 15), "\n");
    });

    const expectedLines = [
      "class DocComments",
      "{",
      "    //",
      "    string M(int param1, string param2)",
      "    {",
      "        return null;",
      "    }",
      "",
      "    /// <summary>",
      "",
      "    /// </summary>",
      "    void M2()",
      "  {",
      "    ", // Should be 2 spaces (C# setting), not 4 (global setting)
      "  }",
      "}",
      "",
    ];

    await waitForExpectedResult<string | undefined>(
      async () => vscode.window.activeTextEditor?.document.getText(),
      10000,
      100,
      (input) => {
        assert.equal(input, expectedLines.join(EOL));
      },
    );
  } finally {
    // Restore original settings
    await globalConfig.update("detectIndentation", true, vscode.ConfigurationTarget.Global);
    await globalConfig.update("tabSize", originalGlobalTabSize, vscode.ConfigurationTarget.Global);
    await csharpConfig.update("tabSize", originalCsharpTabSize, vscode.ConfigurationTarget.Global);
  }
});

function normalizeNewlines(text: string | undefined): string | undefined {
  return text?.replaceAll("\r\n", "\n");
}
