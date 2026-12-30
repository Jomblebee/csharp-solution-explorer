import * as assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { test, waitFor } from "./harness";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

function writeProgram(): string {
  const dir = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src", "ItExternalTerminal");
  mkdirSync(dir, { recursive: true });
  const project = path.join(dir, "ItExternalTerminal.csproj");
  writeFileSync(
    project,
    '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>\n',
  );
  writeFileSync(path.join(dir, "Program.cs"), "System.Threading.Thread.Sleep(120_000);\n");
  return project;
}

/** Presses F5 with `script` as the external terminal; returns the name of the session. */
async function pressF5With(script: string): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), "cse-it-terminal-"));
  const terminal = path.join(dir, "terminal");
  writeFileSync(terminal, `#!/bin/bash\n${script}\n`);
  chmodSync(terminal, 0o755);
  const external = vscode.workspace.getConfiguration("terminal.external");
  const debug = vscode.workspace.getConfiguration("csharpSolutionExplorer.debug");
  try {
    await external.update("linuxExec", terminal, vscode.ConfigurationTarget.Global);
    await debug.update("f5Console", "externalTerminal", vscode.ConfigurationTarget.Workspace);
    await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", writeProgram());
    // Returns once the session runs, or not at all: the message about the terminal must not hold it up.
    await vscode.commands.executeCommand("csharpSolutionExplorer.debug.start");
    return await waitFor("the debug session", 30_000, () => vscode.debug.activeDebugSession?.name);
  } finally {
    await vscode.debug.stopDebugging();
    await waitFor("the end of the session", 30_000, () => (vscode.debug.activeDebugSession ? undefined : true));
    await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", undefined);
    await debug.update("f5Console", undefined, vscode.ConfigurationTarget.Workspace);
    await external.update("linuxExec", undefined, vscode.ConfigurationTarget.Global);
    rmSync(dir, { recursive: true, force: true });
  }
}

// Windows and macOS always have their own terminal.
if (process.platform === "linux") {
  test("F5 uses the external terminal the user set", 120_000, async () => {
    // Called as `terminal -e bash -c <command>`, and ends at once like a terminal that has a server.
    assert.equal(await pressF5With('shift; setsid "$@" < /dev/null > /dev/null 2>&1 &'), "C#: ItExternalTerminal (external terminal)");
  });

  test("F5 falls back to the integrated terminal when the external one crashes", 120_000, async () => {
    assert.equal(await pressF5With("kill -SEGV $$"), "C#: ItExternalTerminal (integrated terminal)");
  });
}
