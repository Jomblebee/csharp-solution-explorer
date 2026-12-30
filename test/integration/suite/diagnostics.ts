import * as assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { test, waitFor } from "./harness";
import { writeFileSync } from "../../shared/lockedFiles";

interface Snapshot {
  status?: string;
  samples: number;
  breaks: number;
  visible: boolean;
  memory?: number;
  snapshots: Array<{ count: number; size: number; change?: number; types: Array<{ name: string; count: number }> }>;
}

const snapshot = async (): Promise<Snapshot> => vscode.commands.executeCommand<Snapshot>("csharpSolutionExplorer.internal.diagnostics");
const until = (what: string, timeoutMs: number, probe: (now: Snapshot) => boolean): Promise<true> =>
  waitFor(what, timeoutMs, async () => probe(await snapshot()) || undefined);

const takeSnapshot = (): Thenable<void> => vscode.commands.executeCommand("csharpSolutionExplorer.internal.diagnostics", "snapshot");

const PROGRAM = `for (var end = System.DateTime.UtcNow.AddMinutes(2); System.DateTime.UtcNow < end; )
{
    System.Threading.Thread.Sleep(50);
}
`;

function writeProgram(): { project: string; source: string } {
  const dir = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src", "ItDiagnostics");
  mkdirSync(dir, { recursive: true });
  const [project, source] = [path.join(dir, "ItDiagnostics.csproj"), path.join(dir, "Program.cs")];
  writeFileSync(
    project,
    '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>\n',
  );
  writeFileSync(source, PROGRAM);
  return { project, source };
}

test("the Diagnostics window opens on F5, takes snapshots, stands still at a breakpoint and stays closed when switched off", 180_000, async () => {
  const { project, source } = writeProgram();
  const start = async (): Promise<void> => {
    const config = { type: "csharp-netcoredbg", request: "launch", name: "Diagnostics", project, console: "internalConsole" };
    assert.ok(await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], config));
  };
  const settings = vscode.workspace.getConfiguration("csharpSolutionExplorer.debug");
  const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(source), new vscode.Position(2, 0)));
  try {
    await start();
    await until("two samples", 60_000, (now) => now.samples >= 2);
    const running = await snapshot();
    assert.equal(running.status, "running");
    assert.ok(running.visible, "the window did not open");
    assert.ok((running.memory ?? 0) > 5 && (running.memory ?? 0) < 2000, `memory: ${String(running.memory)}`);

    await takeSnapshot();
    await takeSnapshot();
    const { snapshots } = await snapshot();
    assert.equal(snapshots.length, 2);
    for (const taken of snapshots) {
      assert.ok(taken.count > 100 && taken.size > 1000, `${taken.count} objects, ${taken.size} bytes`);
      assert.ok((taken.types.find((type) => type.name === "System.String")?.count ?? 0) > 10, "no strings");
    }
    assert.deepEqual(snapshots.map((taken) => typeof taken.change), ["undefined", "number"]);

    vscode.debug.addBreakpoints([breakpoint]);
    await until("the breakpoint", 30_000, (now) => now.status === "paused");
    const paused = await snapshot();
    assert.equal(paused.breaks, 1);
    await takeSnapshot();
    assert.equal((await snapshot()).snapshots.length, 2, "a snapshot of a program that stands still");
    vscode.debug.removeBreakpoints([breakpoint]);
    await vscode.commands.executeCommand("workbench.action.debug.continue");
    await until("a sample after the breakpoint", 30_000, (now) => now.samples > paused.samples + 1);

    await vscode.debug.stopDebugging();
    await until("the end", 30_000, (now) => now.status === "ended");
    assert.ok((await snapshot()).samples > paused.samples, "the curves are gone after the end");

    await settings.update("openDiagnostics", false, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.closeAuxiliaryBar");
    await vscode.commands.executeCommand("workbench.view.explorer");
    await start();
    await until("the second program", 60_000, (now) => now.status === "waiting");
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const off = await snapshot();
    assert.equal(off.visible, false, "the window opened although it is switched off");
    assert.equal(off.samples, 0, "it was measured although nobody looks");
  } finally {
    vscode.debug.removeBreakpoints([breakpoint]);
    await vscode.debug.stopDebugging();
    await settings.update("openDiagnostics", undefined, vscode.ConfigurationTarget.Global);
  }
});

test("the Diagnostics window opens for a program in the integrated terminal too", 120_000, async () => {
  const { project } = writeProgram();
  const settings = vscode.workspace.getConfiguration("csharpSolutionExplorer.debug");
  try {
    await settings.update("f5Console", "integratedTerminal", vscode.ConfigurationTarget.Workspace);
    await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", project);
    await vscode.commands.executeCommand("csharpSolutionExplorer.debug.start");
    await until("two samples", 60_000, (now) => now.status === "running" && now.samples >= 2);
    assert.ok((await snapshot()).visible, "the window did not open");
    await vscode.debug.stopDebugging();
    await until("the end", 30_000, (now) => now.status === "ended");
  } finally {
    await vscode.debug.stopDebugging();
    await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", undefined);
    await settings.update("f5Console", undefined, vscode.ConfigurationTarget.Workspace);
  }
});
