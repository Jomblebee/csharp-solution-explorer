import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { EXTENSION_ID } from "./activation";
import { outputChannelText, test, waitFor } from "./harness";

// The Microsoft.Testing.Platform projects of TaskFlow; each one ends its run with a session-end line.
const MTP_PROJECTS = ["TaskFlow.Tests.MSTest", "TaskFlow.Tests.TUnit", "TaskFlow.Tests.XUnitV3"];

/** Waits until the "C# Tests" channel has not changed for `quietMs`, then returns its text. */
async function settledTestOutput(timeoutMs: number, quietMs: number): Promise<string> {
  let last = "";
  let changedAt = Date.now();
  return waitFor("the C# Tests output to settle", timeoutMs, () => {
    const text = outputChannelText("C# Tests");
    if (text !== last) {
      last = text;
      changedAt = Date.now();
      return undefined;
    }
    return /Finished test session|Testsitzung wurde beendet/.test(text) && Date.now() - changedAt > quietMs ? text : undefined;
  });
}

test("Test Explorer runs all test projects without build errors", 600_000, async () => {
  // Run All does nothing until the extension has discovered the test projects, so it is repeated
  // until the first build starts; on its own this test can run seconds after VS Code opened.
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  await waitFor("the extension to activate", 60_000, () => (extension?.isActive ? true : undefined));
  let lastRunAll = 0;
  await waitFor("Run All to start a build", 120_000, async () => {
    if (outputChannelText("C# Tests").includes("Building ")) {
      return true;
    }
    if (Date.now() - lastRunAll > 15_000) {
      lastRunAll = Date.now();
      await vscode.commands.executeCommand("testing.runAll");
    }
    return undefined;
  });
  const text = await settledTestOutput(400_000, 30_000);
  // The classic VSTest project goes through the same build queue before `dotnet test --no-build`.
  for (const project of [...MTP_PROJECTS, "TaskFlow.Tests"]) {
    assert.ok(text.includes(`Building ${project}…`), `${project} was not built`);
  }
  const sessionsEnded = text.match(/Finished test session|Testsitzung wurde beendet/g)?.length ?? 0;
  assert.ok(sessionsEnded >= MTP_PROJECTS.length, `only ${sessionsEnded} test sessions finished`);
  const buildErrors = text.split("\n").filter((line) => /\berror (CS|MSB)\d+/.test(line));
  assert.deepEqual(buildErrors.slice(0, 3), [], `${buildErrors.length} build error line(s) in "C# Tests"`);
});
