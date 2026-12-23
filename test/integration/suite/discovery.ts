import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { findWorkspaceFiles } from "../../../src/solutionExplorer/solutionDiscovery";
import { test } from "./harness";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

// Runs discovery the way the tree, the language server and the NuGet manager do, inside the real
// VS Code, against a workspace that is its own git repository with a git-ignored copy of the solution
// (what a git worktree under .claude/worktrees or a backup under artifacts/ looks like).
test("discovery leaves out solutions that git ignores, unless turned off", 60_000, async () => {
  const workspace = process.env.CSE_IT_WORKSPACE;
  assert.ok(workspace, "CSE_IT_WORKSPACE is not set");
  const gitDir = path.join(workspace, ".git");
  const copy = path.join(workspace, "artifacts", "Old copy");
  const gitignore = path.join(workspace, ".gitignore");
  assert.ok(!existsSync(gitDir), "the scratch workspace is already a git repository");

  const solutionNames = async (): Promise<string[]> =>
    (await findWorkspaceFiles(["**/*.sln", "**/*.slnx"]))
      .map((uri) => path.relative(workspace, uri.fsPath).split(path.sep).join("/"))
      .sort();
  const config = vscode.workspace.getConfiguration("csharpSolutionExplorer");

  try {
    execFileSync("git", ["init", "-q"], { cwd: workspace });
    writeFileSync(gitignore, "artifacts/\n");
    cpSync(path.join(workspace, "TaskFlow.slnx"), path.join(copy, "TaskFlow.slnx"));

    assert.deepEqual(await solutionNames(), ["Nested/Nested.slnx", "TaskFlow.sln", "TaskFlow.slnx"]);

    await config.update("solutionDiscovery.respectGitIgnore", false, vscode.ConfigurationTarget.Workspace);
    assert.deepEqual(await solutionNames(), [
      "Nested/Nested.slnx",
      "TaskFlow.sln",
      "TaskFlow.slnx",
      "artifacts/Old copy/TaskFlow.slnx",
    ]);
  } finally {
    await config.update("solutionDiscovery.respectGitIgnore", undefined, vscode.ConfigurationTarget.Workspace);
    rmSync(path.join(workspace, "artifacts"), { recursive: true, force: true });
    rmSync(gitDir, { recursive: true, force: true });
    rmSync(gitignore, { force: true });
  }
});
