// The `resourceUri` of the solution, solution folder and project nodes. VS Code decorates a tree
// item by its resourceUri, so these nodes get URIs of their own: the problem markers
// (problemMarkers/) decorate exactly these, and a decoration never lands on the .sln or .csproj
// file in VS Code's own Explorer. Solution and project keep their file's path, so the file icon,
// `fsPath` comparisons and the tree's reveal still work as with a `file:` URI.

import * as vscode from "vscode";

export const SOLUTION_NODE_SCHEME = "csharp-solution-node";
export const SOLUTION_FOLDER_NODE_SCHEME = "csharp-solution-folder-node";
export const PROJECT_NODE_SCHEME = "csharp-project-node";

export function solutionNodeUri(solutionUri: vscode.Uri): vscode.Uri {
  return solutionUri.with({ scheme: SOLUTION_NODE_SCHEME });
}

export function projectNodeUri(projectUri: vscode.Uri): vscode.Uri {
  return projectUri.with({ scheme: PROJECT_NODE_SCHEME });
}

/** A solution folder has no file: its solution's path plus its stable id (unique per solution). */
export function solutionFolderNodeUri(solutionUri: vscode.Uri, stableId: string): vscode.Uri {
  return vscode.Uri.from({ scheme: SOLUTION_FOLDER_NODE_SCHEME, path: solutionUri.path, fragment: stableId });
}
