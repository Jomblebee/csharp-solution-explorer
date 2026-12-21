// The performance run's steps, inside the Extension Development Host (see runPerf.ts): what a user
// does with a large solution, one phase after another. Before each phase the extension's counters
// (src/shared/perfStats.ts) start afresh; after it, they are kept with the phase's name. The report
// goes to CSE_PERF_REPORT as JSON.

import { writeFileSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { PerfSnapshot } from "../../../src/shared/perfStats";

interface Phase {
  name: string;
  /** What the phase waited for, such as "diagnostics quiet for 15 s". */
  note: string;
  snapshot: PerfSnapshot;
}

const EXTENSION_ID = "jomblebee.jomblebee-csharp-solution-explorer";
const workspace = (): string => process.env.CSE_PERF_WORKSPACE ?? "";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const stats = (action?: "reset"): Thenable<PerfSnapshot> =>
  vscode.commands.executeCommand<PerfSnapshot>("csharpSolutionExplorer.internal.perfStats", action);

async function waitFor<T>(what: string, timeoutMs: number, probe: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${what}`);
    }
    await sleep(500);
  }
}

/** Waits until no diagnostics changed for `quietMs`, at most `timeoutMs`; returns how long that took. */
async function diagnosticsQuiet(quietMs: number, timeoutMs: number): Promise<number> {
  const start = Date.now();
  let last = -1;
  let since = Date.now();
  await waitFor(`diagnostics quiet for ${quietMs / 1000} s`, timeoutMs, async () => {
    const events = (await stats()).entries["diagnostics: change events"]?.count ?? 0;
    if (events !== last) {
      last = events;
      since = Date.now();
      return undefined;
    }
    return Date.now() - since >= quietMs ? true : undefined;
  });
  return Date.now() - start - quietMs;
}

function diagnosticCount(): number {
  return vscode.languages.getDiagnostics().reduce((sum, [, diagnostics]) => sum + diagnostics.length, 0);
}

/** The project folders of the generated solution, in order. */
async function projectFolders(): Promise<string[]> {
  const projects = await vscode.workspace.findFiles("src/*/*.csproj");
  return projects.map((uri) => path.dirname(uri.fsPath)).sort();
}

/** VS Code calls this through --extensionTestsPath. */
export async function run(): Promise<void> {
  const phases: Phase[] = [];
  const phase = async (name: string, body: () => Promise<string>): Promise<void> => {
    console.log(`  … ${name}`);
    await stats("reset");
    const note = await body();
    phases.push({ name, note, snapshot: await stats() });
    console.log(`    ${note}`);
  };

  await vscode.extensions.getExtension(EXTENSION_ID)?.activate();

  await phase("Open: the language server loads and analyses the solution", async () => {
    await waitFor("the language server to load the solution", 900_000, async () => {
      const status = await vscode.commands.executeCommand<{ phase: string; activity?: string; detail?: string }>(
        "csharpSolutionExplorer.internal.languageServerStatus",
      );
      if (status.phase === "failed") {
        throw new Error(`The language server failed: ${status.detail}`);
      }
      return status.phase === "running" && !status.activity ? true : undefined;
    });
    const analysing = await diagnosticsQuiet(20_000, 1_200_000);
    return `analysis done ${Math.round(analysing / 1000)} s after loading, ${diagnosticCount()} diagnostics`;
  });

  await phase("Show the Error List and expand 10 projects in the Solution Explorer", async () => {
    await vscode.commands.executeCommand("csharpSolutionExplorer.errorList.show");
    await vscode.commands.executeCommand("csharpSolutionExplorer.view.focus");
    const folders = (await projectFolders()).slice(0, 10);
    for (const folder of folders) {
      const file = (await vscode.workspace.findFiles(new vscode.RelativePattern(folder, "*/*.cs"), undefined, 1))[0];
      if (file) {
        await vscode.commands.executeCommand("csharpSolutionExplorer.revealInTree", file);
      }
    }
    await sleep(5_000);
    return `${folders.length} projects revealed`;
  });

  await phase("Build the solution (Error List and tree open)", async () => {
    const start = Date.now();
    await vscode.commands.executeCommand("csharpSolutionExplorer.buildSolution");
    await waitFor("the build to finish", 1_200_000, async () =>
      ((await stats()).entries["Build: finished"]?.count ?? 0) > 0 ? true : undefined,
    );
    const build = Date.now() - start;
    await diagnosticsQuiet(10_000, 300_000);
    return `build took ${Math.round(build / 1000)} s, ${diagnosticCount()} diagnostics after it`;
  });

  await phase("Type in a file: 10 edits, 1 s apart", async () => {
    const folder = (await projectFolders())[0];
    const file = (await vscode.workspace.findFiles(new vscode.RelativePattern(folder, "*/*.cs"), undefined, 1))[0];
    const document = await vscode.workspace.openTextDocument(file);
    const editor = await vscode.window.showTextDocument(document);
    for (let i = 0; i < 10; i++) {
      await editor.edit((edit) => edit.insert(new vscode.Position(document.lineCount - 1, 0), `// edit ${i}\nint broken${i} = ;\n`));
      await sleep(1_000);
    }
    await diagnosticsQuiet(5_000, 120_000);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    return `${path.basename(file.fsPath)} edited`;
  });

  await phase("Idle for 20 s", async () => {
    await sleep(20_000);
    return "nothing done";
  });

  writeFileSync(process.env.CSE_PERF_REPORT ?? path.join(workspace(), "perf-report.json"), JSON.stringify({ phases }, null, 2));
}
