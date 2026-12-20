import * as assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { outputChannelText, test, waitFor } from "./harness";

const MARKER = "integration-run-ok";

/**
 * A console project that exists only in the scratch workspace: prints a marker and exits with 7.
 * Written once, so the second start finds nothing changed.
 */
function writeConsoleProject(): string {
  const dir = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src", "ItConsole");
  if (existsSync(path.join(dir, "ItConsole.csproj"))) {
    return path.join(dir, "ItConsole.csproj");
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "ItConsole.csproj"),
    '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n' +
      "    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n",
  );
  writeFileSync(path.join(dir, "Program.cs"), `System.Console.WriteLine("${MARKER}");\nreturn 7;\n`);
  return path.join(dir, "ItConsole.csproj");
}

interface DebugRun {
  output: string;
  exitCode: number | undefined;
}

/** netcoredbg on macOS arm64 reports exit code 0 for every program (Samsung/netcoredbg#256). */
const NETCOREDBG_REPORTS_EXIT_CODE_0 = process.platform === "darwin" && process.arch === "arm64";

/** Starts the project under the debugger and resolves once the session ended. */
async function debugProject(project: string): Promise<DebugRun> {
  const run: DebugRun = { output: "", exitCode: undefined };
  const tracker = vscode.debug.registerDebugAdapterTrackerFactory("csharp-netcoredbg", {
    createDebugAdapterTracker: () => ({
      onDidSendMessage: (message: { type?: string; event?: string; body?: { output?: string; exitCode?: number } }) => {
        if (message.type !== "event") {
          return;
        }
        if (message.event === "output" && message.body?.output) {
          run.output += message.body.output;
        } else if (message.event === "exited") {
          run.exitCode = message.body?.exitCode;
        }
      },
    }),
  });
  let terminated = false;
  const ended = vscode.debug.onDidTerminateDebugSession(() => {
    terminated = true;
  });
  try {
    const started = await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
      type: "csharp-netcoredbg",
      request: "launch",
      name: "Integration: ItConsole",
      project,
    });
    assert.ok(started, "the debug session did not start");
    await waitFor("the debug session to end", 280_000, () => (terminated ? true : undefined));
  } finally {
    tracker.dispose();
    ended.dispose();
  }
  return run;
}

test("F5 builds, runs a console project under the debugger and reports its exit code", 300_000, async () => {
  const project = writeConsoleProject();
  // A file written in the very moment the build starts counts as changed for the next build check.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const run = await debugProject(project);
  assert.ok(run.output.includes(MARKER), `program output missing; got: ${run.output.slice(-500)}`);
  if (NETCOREDBG_REPORTS_EXIT_CODE_0) {
    // Expected failure, inverted on purpose: netcoredbg on macOS arm64 reports 0 whatever the
    // program returns (https://github.com/Samsung/netcoredbg/issues/256). Once a fixed netcoredbg is
    // pinned this turns red, and the special case goes.
    assert.equal(
      run.exitCode,
      0,
      `netcoredbg#256 looks fixed: the exit code is now ${String(run.exitCode)} on macOS arm64. ` +
        "Remove NETCOREDBG_REPORTS_EXIT_CODE_0 and the note in docs/debugging.md.",
    );
    return;
  }
  assert.equal(run.exitCode, 7);
});

test("a second F5 without changes skips the build", 180_000, async () => {
  const project = writeConsoleProject();
  const before = outputChannelText("C# Debugger").split("Build skipped:").length;
  const run = await debugProject(project);
  assert.ok(run.output.includes(MARKER), "program output missing on the second start");
  const after = outputChannelText("C# Debugger").split("Build skipped:").length;
  assert.equal(after, before + 1, "the C# Debugger channel reports no skipped build");
});
