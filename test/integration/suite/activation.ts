import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { test, waitFor } from "./harness";

export const EXTENSION_ID = "jomblebee.jomblebee-csharp-solution-explorer";

test("activates on a workspace with a solution", 60_000, async () => {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is not loaded`);
  await waitFor("the extension to activate", 50_000, () => (extension.isActive ? true : undefined));

  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 1);
  const solutions = await vscode.workspace.findFiles("*.{sln,slnx}");
  assert.deepEqual(solutions.map((uri) => uri.path.split("/").pop()).sort(), ["TaskFlow.sln", "TaskFlow.slnx"]);
});

test("registers the Solution Explorer commands", 10_000, async () => {
  const commands = await vscode.commands.getCommands(true);
  for (const id of ["csharpSolutionExplorer.refresh", "csharpSolutionExplorer.buildSolution"]) {
    assert.ok(commands.includes(id), `command ${id} is missing`);
  }
});
