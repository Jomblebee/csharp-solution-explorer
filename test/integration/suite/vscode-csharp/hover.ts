/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/hover.integration.test.ts

import * as assert from "node:assert/strict";
import { EOL } from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { closeAllEditorsAsync, openFileInWorkspaceAsync, skippedPortedTest } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run.

const NAME = "vscode-csharp: Hover Tests >";

const hooks = {
  beforeEach: async (): Promise<void> => {
    await openFileInWorkspaceAsync(path.join("src", "app", "hover.cs"));
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

// FINDING: the expected hover starts the declaration with a zero-width space (\u200B), which Roslyn
// adds only when the client announces `_roslyn_supportsCSharpDeclarationMarkers` in its hover
// capabilities (HoverHandler.cs, dotnet/roslyn#86272); Microsoft's client does that
// (src/lsptoolshost/hover/hoverFeature.ts) and ships a TextMate grammar that colours the marked
// declaration. This extension's client does not, and its pinned server (5.12.0-1.26452.1) may
// predate the marker. Ported and run once: the text was identical except that the line after
// "```csharp" read "bool testissue.Compare(...)" without the \u200B. Only the colouring of the
// declaration in the hover is missing.
skippedPortedTest(`${NAME} Hover returns correct documentation`, "FINDING: no C# declaration marker in hovers (client capability not sent)", hooks, async () => {
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
    "vscode.executeHoverProvider",
    vscode.window.activeTextEditor!.document.uri,
    new vscode.Position(33, 27),
  );

  const expected = `\`\`\`csharp${EOL}\u200Bbool testissue.Compare(int gameObject, string tagName)${EOL}\`\`\`${EOL}  ${EOL}A cref&nbsp;testissue  ${EOL}**strong text**  ${EOL}_italic text_  ${EOL}<u>underline text</u>  ${EOL}  ${EOL}•&nbsp;Item 1\\.  ${EOL}•&nbsp;Item 2\\.  ${EOL}  ${EOL}[link text](https://google.com)  ${EOL}  ${EOL}Remarks are cool too\\.  ${EOL}  ${EOL}Returns:  ${EOL}&nbsp;&nbsp;a string  ${EOL}  ${EOL}Exceptions:  ${EOL}&nbsp;&nbsp;NullReferenceException  ${EOL}`;

  assert.equal(hovers.length, 1);
  assert.equal((hovers[0].contents[0] as vscode.MarkdownString).value, expected);
  assert.deepEqual(hovers[0].range, new vscode.Range(33, 27, 33, 34));
});
