import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { test, waitFor } from "./harness";

// Runs last in the `several` scenario: switching the solution changes what the project pickers and
// the Test Explorer offer and what the language server loads. By now the F5 test has written
// src/ItConsole, a project in no solution, which must not be offered.

interface ActiveSolutionView {
  resolution: { kind: string; solution?: string };
  projects: string[];
}

const view = (): Thenable<ActiveSolutionView> =>
  vscode.commands.executeCommand<ActiveSolutionView>("csharpSolutionExplorer.internal.activeSolution");
const serverSolution = async (): Promise<string | undefined> =>
  (await vscode.commands.executeCommand<{ solution?: string }>("csharpSolutionExplorer.internal.languageServerStatus")).solution;

test("the project pickers offer only the active solution's projects", 30_000, async () => {
  const projects = [...(await view()).projects].sort();
  assert.deepEqual(projects, [
    "TaskFlow.Application",
    "TaskFlow.Domain",
    "TaskFlow.Infrastructure",
    "TaskFlow.Tests",
    "TaskFlow.Tests.MSTest",
    "TaskFlow.Tests.TUnit",
    "TaskFlow.Tests.XUnitV3",
    "TaskFlow.Web",
  ]);
});

test("Switch Solution… changes the projects and the language server's solution", 300_000, async () => {
  // The quick pick itself is covered by the Open Solution… test; here the command takes the path.
  const nested = path.join("Nested", "Nested.slnx");
  await vscode.commands.executeCommand("csharpSolutionExplorer.switchSolution", path.join(process.env.CSE_IT_WORKSPACE ?? "", nested));
  await waitFor("Nested.slnx to be active", 20_000, async () =>
    (await view()).resolution.solution?.endsWith(nested) ? true : undefined,
  );
  assert.deepEqual((await view()).projects, ["TaskFlow.Domain"]);
  await waitFor("the language server to open Nested.slnx", 290_000, async () =>
    (await serverSolution())?.endsWith(nested) ? true : undefined,
  );
});
