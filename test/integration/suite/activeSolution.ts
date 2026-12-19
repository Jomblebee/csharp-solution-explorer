import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { EXTENSION_ID } from "./activation";
import { scenarioTest, test, waitFor } from "./harness";

// One active solution (docs/design/active-solution.md), in two VS Code starts: a folder with
// several solutions shows the start page until one is chosen, and a folder with a single solution
// opens it right away. That a choice survives reopening is a unit test (activeSolutionState):
// an extension-test window never writes its workspace state to disk.

interface ActiveSolutionView {
  resolution: { kind: "active"; solution: string; reason: string } | { kind: "choose"; candidates: string[] } | { kind: "none" };
  choicePending: boolean;
}

interface ServerStatusView {
  phase: string;
  solution?: string;
  awaitingSolution?: boolean;
}

const workspace = (): string => process.env.CSE_IT_WORKSPACE ?? "";
const activeSolution = (): Thenable<ActiveSolutionView> =>
  vscode.commands.executeCommand<ActiveSolutionView>("csharpSolutionExplorer.internal.activeSolution");
const serverStatus = (): Thenable<ServerStatusView> =>
  vscode.commands.executeCommand<ServerStatusView>("csharpSolutionExplorer.internal.languageServerStatus");
const relative = (file: string | undefined): string | undefined =>
  file === undefined ? undefined : path.relative(workspace(), file).split(path.sep).join("/");

async function activated(): Promise<void> {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is not loaded`);
  await waitFor("the extension to activate", 50_000, () => (extension.isActive ? true : undefined));
}

/** Waits until the active solution is `expected` (relative to the workspace). */
async function expectActive(expected: string): Promise<void> {
  await waitFor(`${expected} to be the active solution`, 20_000, async () => {
    const view = await activeSolution();
    return view.resolution.kind === "active" && relative(view.resolution.solution) === expected ? true : undefined;
  });
  assert.equal((await activeSolution()).choicePending, false);
}

/** Waits until the language server has opened `expected` (relative to the workspace). */
async function expectServerSolution(expected: string, timeoutMs: number): Promise<void> {
  await waitFor(`the language server to open ${expected}`, timeoutMs, async () =>
    relative((await serverStatus()).solution) === expected ? true : undefined,
  );
}

test("several solutions: the start page shows and the language server waits", 600_000, async () => {
  const view = await waitFor("discovery to finish", 20_000, async () => {
    const current = await activeSolution();
    return current.resolution.kind === "none" ? undefined : current;
  });
  assert.equal(view.choicePending, true);
  assert.equal(view.resolution.kind, "choose");
  if (view.resolution.kind === "choose") {
    assert.deepEqual(view.resolution.candidates.map(relative), ["TaskFlow.sln", "TaskFlow.slnx", "Nested/Nested.slnx"]);
  }
  // Includes the server download on a fresh profile.
  const status = await waitFor("the language server to wait for a solution", 590_000, async () => {
    const current = await serverStatus();
    return current.awaitingSolution ? current : undefined;
  });
  assert.equal(status.solution, undefined);
});

test("several solutions: Open Solution… opens the picked one in the tree and the language server", 300_000, async () => {
  // The real quick pick: run the start page's command and accept its first entry (the shallowest).
  // Accept until the pick arrives: when the list opens depends on the machine.
  let picked = false;
  const picking = vscode.commands.executeCommand("csharpSolutionExplorer.switchSolution").then(() => {
    picked = true;
  });
  await waitFor("the quick pick to accept an entry", 20_000, async () => {
    await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    return picked ? true : undefined;
  });
  await picking;

  await expectActive("TaskFlow.sln");
  await expectServerSolution("TaskFlow.sln", 290_000);
});

scenarioTest("single", "a single solution: opens right away, no start page", 300_000, async () => {
  await activated();
  await expectActive("TaskFlow.slnx");
  await expectServerSolution("TaskFlow.slnx", 290_000);
});
