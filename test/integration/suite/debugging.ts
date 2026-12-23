import * as assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { outputChannelText, test, waitFor } from "./harness";
import { writeFileSync } from "../../shared/lockedFiles";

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
  /** What netcoredbg answered to requests that failed. */
  failures: string[];
}

/** netcoredbg gives a program five seconds to start; a busy CI machine can need longer. */
const START_TIMED_OUT = "Failed command 'configurationDone' : 0x80004005";

/** netcoredbg on macOS arm64 reports exit code 0 for every program (Samsung/netcoredbg#256). */
const NETCOREDBG_REPORTS_EXIT_CODE_0 = process.platform === "darwin" && process.arch === "arm64";

/** Debugs the project until its session ends, and once more when it started too slowly for netcoredbg. */
async function debugProject(project: string): Promise<DebugRun> {
  const run = await debugOnce(project);
  if (!run.failures.includes(START_TIMED_OUT)) {
    return run;
  }
  console.log("    the program started too slowly for netcoredbg; starting it again");
  return debugOnce(project);
}

async function debugOnce(project: string): Promise<DebugRun> {
  const run: DebugRun = { output: "", exitCode: undefined, failures: [] };
  const tracker = vscode.debug.registerDebugAdapterTrackerFactory("csharp-netcoredbg", {
    createDebugAdapterTracker: () => ({
      onDidSendMessage: (message: {
        type?: string;
        event?: string;
        success?: boolean;
        message?: string;
        body?: { output?: string; exitCode?: number };
      }) => {
        if (message.type === "response" && message.success === false) {
          run.failures.push(message.message ?? "");
        }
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
  assert.ok(run.output.includes(MARKER), `program output missing; got: ${run.output.slice(-500)}; failed requests: ${run.failures.join(", ")}`);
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
  assert.ok(after > before, "the C# Debugger channel reports no skipped build");
});

/** Waits for the debugger, then passes everything that could stop it, and ends in an unhandled exception. */
const STOPS_PROGRAM = (marker: string): string => `using System.Diagnostics;

while (!Debugger.IsAttached) Thread.Sleep(50);
Thread.Sleep(2000);
Work();
Debugger.Break();
File.AppendAllText(@"${marker}", "after break;");
throw new InvalidOperationException("unhandled");

static void Work()
{
    try { throw new InvalidOperationException("caught"); } catch (InvalidOperationException) { }
    File.AppendAllText(@"${marker}", "worked;"); // breakpoint
}
`;

test("Ctrl+F5 runs past breakpoints, Debugger.Break() and an unhandled exception", 240_000, async () => {
  const dir = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src", "ItNoStops");
  const [project, source, marker] = ["ItNoStops.csproj", "Program.cs", "marker.txt"].map((name) => path.join(dir, name));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    project,
    '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n' +
      "    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n",
  );
  const text = STOPS_PROGRAM(marker);
  writeFileSync(source, text);
  const line = text.split("\n").findIndex((l) => l.includes("// breakpoint"));
  const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(source), new vscode.Position(line, 0)));
  const events: string[] = [];
  let ended = false;
  const disposables = [
    vscode.debug.registerDebugAdapterTrackerFactory("csharp-netcoredbg", {
      createDebugAdapterTracker: () => ({
        onDidSendMessage: (message: { event?: string }) => void (message.event && events.push(message.event)),
      }),
    }),
    vscode.debug.onDidTerminateDebugSession(() => (ended = true)),
  ];
  const config = vscode.workspace.getConfiguration("csharpSolutionExplorer.debug");
  try {
    vscode.debug.addBreakpoints([breakpoint]);
    // The external terminal, the default, goes the same way but would open a window on the desktop.
    await config.update("f5Console", "integratedTerminal", vscode.ConfigurationTarget.Workspace);
    await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", project);
    await vscode.commands.executeCommand("csharpSolutionExplorer.debug.startWithoutDebugging");
    await waitFor("the program to end by itself", 60_000, () => (ended ? true : undefined));
    assert.equal(readFileSync(marker, "utf8"), "worked;after break;");
    assert.ok(!events.includes("stopped"), "VS Code was told that the program stopped");
  } finally {
    disposables.forEach((d) => d.dispose());
    vscode.debug.removeBreakpoints([breakpoint]);
    await vscode.debug.stopDebugging();
    await config.update("f5Console", undefined, vscode.ConfigurationTarget.Workspace);
    await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", undefined);
  }
});

for (const f5Console of ["internalConsole", "integratedTerminal"]) {
  test(`Restart ends the program and starts it again with the changed code (${f5Console})`, 240_000, async () => {
    const name = `ItRestart${f5Console === "internalConsole" ? "Console" : "Terminal"}`;
    const dir = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src", name);
    const [project, source, marker] = [`${name}.csproj`, "Program.cs", "marker.txt"].map((file) => path.join(dir, file));
    const program = (version: string): string =>
      `System.IO.File.AppendAllText(@"${marker}", "${version};");\nSystem.Threading.Thread.Sleep(-1);\n`;
    const written = (): string => (existsSync(marker) ? readFileSync(marker, "utf8") : "");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      project,
      '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n' +
        "    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n",
    );
    writeFileSync(source, program("first"));
    const sessions = new Set<string>();
    const disposables = [
      vscode.debug.onDidStartDebugSession((session) => void sessions.add(session.id)),
      vscode.debug.onDidTerminateDebugSession((session) => void sessions.delete(session.id)),
    ];
    const config = vscode.workspace.getConfiguration("csharpSolutionExplorer.debug");
    try {
      await config.update("f5Console", f5Console, vscode.ConfigurationTarget.Workspace);
      await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", project);
      await vscode.commands.executeCommand("csharpSolutionExplorer.debug.start");
      await waitFor("the first run", 90_000, () => (written() === "first;" && sessions.size === 1 ? true : undefined));
      const [first] = sessions;
      writeFileSync(source, program("second"));
      await vscode.commands.executeCommand("workbench.action.debug.restart");
      await waitFor("the second run", 90_000, () => (written() === "first;second;" ? true : undefined));
      await waitFor("only the new session", 30_000, () => (sessions.size === 1 && !sessions.has(first) ? true : undefined));
    } finally {
      await vscode.debug.stopDebugging();
      await waitFor("the clean-up", 30_000, () => (sessions.size === 0 ? true : undefined)).catch(() => undefined);
      disposables.forEach((d) => d.dispose());
      await config.update("f5Console", undefined, vscode.ConfigurationTarget.Workspace);
      await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", undefined);
    }
  });
}
