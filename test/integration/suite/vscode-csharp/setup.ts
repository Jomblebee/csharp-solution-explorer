// The first test of the `mscsharp` scenario: it waits for what each of Microsoft's test files
// awaits in its beforeAll (`activateCSharpExtension`), once for all of them. The first start of a
// profile may include the server download.

import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { activateCSharpExtension } from "./integrationHelpers";
import { scenarioSetup } from "../harness";

scenarioSetup("mscsharp", "vscode-csharp: the language server loads slnWithCsproj", 600_000, async () => {
  const solutions = await vscode.workspace.findFiles("*.{sln,slnx}");
  assert.deepEqual(
    solutions.map((uri) => uri.path.split("/").pop()),
    ["b_SecondInOrder_SlnFile.sln"],
  );
  await activateCSharpExtension(590_000);
});
