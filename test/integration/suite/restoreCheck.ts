// A project restored somewhere else: its assets file names a package folder that does not exist
// here, as when a dev container reads what its host restored. After loading, the extension finds it
// and, with restoreForeignProjects set to "always", restores and restarts the language server.

import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { outputChannelText, scenarioTest, waitFor } from "./harness";
import { writeFileSync } from "../../shared/lockedFiles";

const workspace = (): string => process.env.CSE_IT_WORKSPACE ?? "";

interface ServerStatus {
  phase?: string;
  solution?: string;
  activity?: string;
}

async function serverStatus(): Promise<ServerStatus> {
  return (await vscode.commands.executeCommand<ServerStatus>("csharpSolutionExplorer.internal.languageServerStatus")) ?? {};
}

function packageFolders(assetsFile: string): string[] {
  const assets = JSON.parse(readFileSync(assetsFile, "utf8")) as { packageFolders?: Record<string, unknown> };
  return Object.keys(assets.packageFolders ?? {});
}

scenarioTest("single", "a project restored on another machine is restored here and loads", 600_000, async () => {
  const project = path.join(workspace(), "src", "TaskFlow.Domain", "TaskFlow.Domain.csproj");
  const assetsFile = path.join(path.dirname(project), "obj", "project.assets.json");
  await waitFor("the language server to load the solution", 590_000, async () => {
    const status = await serverStatus();
    return status.phase === "running" && status.solution && !status.activity ? true : undefined;
  });

  // Set first: the check after the server's first load may come before or after the file is changed.
  const config = vscode.workspace.getConfiguration("csharpSolutionExplorer.languageServer");
  await config.update("restoreForeignProjects", "always", vscode.ConfigurationTarget.Workspace);
  try {
    const restored = spawnSync("dotnet", ["restore", project], { encoding: "utf8", env: { ...process.env, DOTNET_CLI_UI_LANGUAGE: "en" } });
    assert.equal(restored.status, 0, `dotnet restore failed: ${restored.stdout}${restored.stderr}`);

    // What the host wrote, as the container reads it: a package folder that does not exist here.
    const missing = path.join(os.tmpdir(), `cse-it-missing-packages-${process.pid}`) + path.sep;
    const assets = JSON.parse(readFileSync(assetsFile, "utf8")) as { packageFolders?: Record<string, unknown> };
    assets.packageFolders = { [missing]: {} };
    writeFileSync(assetsFile, JSON.stringify(assets, null, 2));

    await vscode.commands.executeCommand("csharpSolutionExplorer.languageServer.restart");
    await waitFor("the extension to restore the project", 580_000, () =>
      packageFolders(assetsFile).includes(missing) ? undefined : true,
    );
    assert.match(outputChannelText("C# Language Server"), /\[restore\] 1 of \d+ projects were restored on another machine/);
    assert.match(outputChannelText("C# Language Server"), new RegExp(`TaskFlow\\.Domain\\.csproj: package folder .*cse-it-missing-packages`));
  } finally {
    await config.update("restoreForeignProjects", undefined, vscode.ConfigurationTarget.Workspace);
  }
});
