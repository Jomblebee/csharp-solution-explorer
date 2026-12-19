// The build before a test run, shared by the MTP and the classic VSTest path. It goes through
// `build()`, so it waits for any other build of the extension: running several test projects at
// once would otherwise build their shared references concurrently and collide in obj/.

import * as vscode from "vscode";
import { build, type BuildResult } from "../solutionExplorer/dotnetCli.js";
import { reportBuildProblems } from "../solutionExplorer/buildProblems/buildProblems.js";
import { makeReporter } from "../shared/httpDownload.js";
import type { TargetProject } from "../solutionExplorer/workspaceProjects.js";

export async function buildTestProject(
  project: TargetProject,
  framework: string | undefined,
  output: vscode.OutputChannel,
): Promise<BuildResult> {
  output.appendLine(`Building ${project.name}…`);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Building ${project.name}…`, cancellable: false },
    (progress) => build(project.uri.fsPath, { framework, configuration: "Debug", onProgress: makeReporter(progress) }),
  );
  output.appendLine(result.output);
  reportBuildProblems(result.output);
  return result;
}
