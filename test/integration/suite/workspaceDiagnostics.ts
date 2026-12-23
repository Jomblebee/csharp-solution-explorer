import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { outputChannelText, test, waitFor } from "./harness";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

// Full-solution diagnostics (the default `diagnosticsScope`) must keep arriving for files nobody
// opened, minutes after the start. The sample's TaskFlow.Domain has a [GeneratedRegex]: its
// source-generated document once made every workspace/diagnostic request after the first fail, and
// after six failures the language client stopped asking for good, so the Problems panel froze on
// whatever the first pulls had delivered.

const PULL_FAILED = "Workspace diagnostic pull failed";

test("full-solution diagnostics keep coming for closed files, also with generated code", 240_000, async () => {
  // Long enough for well over six pulls (one every 2 s) after the solution loaded.
  await new Promise((resolve) => setTimeout(resolve, 30_000));

  const file = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src", "TaskFlow.Application", "ItUnusedVariable.cs");
  writeFileSync(
    file,
    "namespace TaskFlow.Application;\n\npublic static class ItUnusedVariable\n{\n    public static void Run()\n    {\n        int unused = 1;\n    }\n}\n",
  );
  try {
    // Never opened in an editor: only the workspace-wide pull can report it.
    const diagnostic = await waitFor("CS0219 in the closed file ItUnusedVariable.cs", 180_000, () =>
      vscode.languages.getDiagnostics(vscode.Uri.file(file)).find((d) => {
        const code = typeof d.code === "object" ? d.code.value : d.code;
        return String(code) === "CS0219";
      }),
    );
    assert.equal(diagnostic.range.start.line, 6);
    assert.ok(!outputChannelText("C# Language Server").includes(PULL_FAILED), `the log says "${PULL_FAILED}"`);
  } finally {
    rmSync(file, { force: true });
  }
});
