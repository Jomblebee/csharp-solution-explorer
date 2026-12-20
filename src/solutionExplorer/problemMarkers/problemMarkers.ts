// Problem markers on the Solution Explorer's projects, solution folders and solution, like Visual
// Studio's Solution Explorer: a red (errors) or yellow (warnings) name and a dot, counted from every
// file below, also while the node is collapsed. Files and real folders already get VS Code's own
// problem decorations through their `file:` resourceUri; these nodes have URIs of their own
// (tree/treeNodeUris.ts), which this provider decorates.

import * as vscode from "vscode";
import { getProjectRootDir, isLikelyCsproj } from "../parsers/csprojReader.js";
import { buildSolutionTree, parseNestedProjects, parseSolutionFile, SolutionTreeNode } from "../parsers/slnParser.js";
import { parseSlnxFile } from "../parsers/slnxParser.js";
import { getRootItems } from "../tree/solutionNodes.js";
import { ProjectTreeItem, SolutionTreeItem } from "../tree/treeItems.js";
import { projectNodeUri, solutionFolderNodeUri, solutionNodeUri } from "../tree/treeNodeUris.js";
import { changedKeys, describeCount, MarkerProblem, MarkerProject, ProblemCount, rollUpProblems } from "./problemRollup.js";

/** Diagnostics arrive in bursts (a build, a full-solution analysis): count once per burst. */
const RECOUNT_DELAY_MS = 250;
/** Solution and project files change in bursts too (a branch switch, a restore). */
const REBUILD_DELAY_MS = 500;

export class ProblemMarkerProvider implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri[]>();
  readonly onDidChangeFileDecorations = this.changed.event;

  private projects: MarkerProject[] = [];
  private counts = new Map<string, ProblemCount>();
  private readonly uris = new Map<string, vscode.Uri>();
  private recountTimer: NodeJS.Timeout | undefined;
  private rebuildTimer: NodeJS.Timeout | undefined;
  /** Bumped per model rebuild, so a slower, older rebuild never overwrites a newer one. */
  private modelRun = 0;
  private readonly subscriptions: vscode.Disposable[] = [];

  /**
   * `onDidChangeSolution` subscribes to changes of the active solution and returns the unsubscribe
   * function. The model is rebuilt only when what it reads changes (the active solution, a solution
   * or project file, the workspace folders), never on the many file changes of a build.
   */
  constructor(onDidChangeSolution: (listener: () => void) => () => void) {
    const watcher = vscode.workspace.createFileSystemWatcher("**/*.{sln,slnx,csproj}");
    const rebuild = (): void => this.scheduleRebuild();
    this.subscriptions.push(
      watcher,
      watcher.onDidCreate(rebuild),
      watcher.onDidChange(rebuild),
      watcher.onDidDelete(rebuild),
      vscode.workspace.onDidChangeWorkspaceFolders(rebuild),
      { dispose: onDidChangeSolution(rebuild) },
      vscode.languages.onDidChangeDiagnostics(() => this.scheduleRecount()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("problems.decorations.enabled")) {
          // The counts stay the same, so every marked node is redrawn.
          this.changed.fire([...this.counts.keys()].map((key) => this.uris.get(key)).filter((uri) => uri !== undefined));
        }
      }),
    );
    void this.rebuildModel();
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    const count = this.counts.get(uri.toString());
    if (!count || !enabled()) {
      return undefined;
    }
    const color = count.errors > 0 ? "list.errorForeground" : "list.warningForeground";
    return new vscode.FileDecoration("●", describeCount(count), new vscode.ThemeColor(color));
  }

  /** The current counts by node URI, for the integration tests. */
  snapshot(): Record<string, ProblemCount> {
    return Object.fromEntries(this.counts);
  }

  /** Reads the tree's projects and the folders above them anew, then recounts. */
  private async rebuildModel(): Promise<void> {
    const run = ++this.modelRun;
    const projects: MarkerProject[] = [];
    try {
      for (const root of await getRootItems()) {
        if (root instanceof SolutionTreeItem) {
          projects.push(...(await this.solutionProjects(root.info.uri)));
        } else if (root instanceof ProjectTreeItem) {
          projects.push(this.project(root.info.uri, []));
        }
      }
    } catch {
      // An unreadable solution leaves the markers as they were; the next tree change tries again.
      return;
    }
    if (run !== this.modelRun) {
      return;
    }
    this.projects = projects;
    this.recount();
  }

  private async solutionProjects(solutionUri: vscode.Uri): Promise<MarkerProject[]> {
    const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(solutionUri));
    const tree = solutionUri.fsPath.toLowerCase().endsWith(".slnx")
      ? parseSlnxFile(text)
      : buildSolutionTree(parseSolutionFile(text), parseNestedProjects(text));
    const solutionDir = vscode.Uri.joinPath(solutionUri, "..");
    const projects: MarkerProject[] = [];
    // The same stable ids as the tree (solutionNodes.ts), so the keys match the folder nodes.
    const walk = (nodes: SolutionTreeNode[], parentKey: string, containers: string[]): void => {
      for (const node of nodes) {
        if (node.kind === "solutionFolder") {
          const stableId = `${parentKey}/${node.name}#${node.guid}`;
          walk(node.children, stableId, [this.remember(solutionFolderNodeUri(solutionUri, stableId)), ...containers]);
        } else if (isLikelyCsproj(node.relativePath)) {
          projects.push(this.project(vscode.Uri.joinPath(solutionDir, node.relativePath), containers));
        }
      }
    };
    walk(tree, "", [this.remember(solutionNodeUri(solutionUri))]);
    return projects;
  }

  private project(csprojUri: vscode.Uri, containers: string[]): MarkerProject {
    return { key: this.remember(projectNodeUri(csprojUri)), rootDir: getProjectRootDir(csprojUri.fsPath), containers };
  }

  /** Keeps the node's URI for the change event and returns its key. */
  private remember(uri: vscode.Uri): string {
    const key = uri.toString();
    this.uris.set(key, uri);
    return key;
  }

  private scheduleRebuild(): void {
    if (this.rebuildTimer) {
      clearTimeout(this.rebuildTimer);
    }
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = undefined;
      void this.rebuildModel();
    }, REBUILD_DELAY_MS);
  }

  private scheduleRecount(): void {
    if (this.recountTimer) {
      clearTimeout(this.recountTimer);
    }
    this.recountTimer = setTimeout(() => this.recount(), RECOUNT_DELAY_MS);
  }

  private recount(): void {
    this.recountTimer = undefined;
    const problems: MarkerProblem[] = [];
    for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
      if (uri.scheme !== "file") {
        continue;
      }
      for (const diagnostic of diagnostics) {
        if (diagnostic.severity === vscode.DiagnosticSeverity.Error) {
          problems.push({ fsPath: uri.fsPath, severity: "error" });
        } else if (diagnostic.severity === vscode.DiagnosticSeverity.Warning) {
          problems.push({ fsPath: uri.fsPath, severity: "warning" });
        }
      }
    }
    const counts = rollUpProblems(this.projects, problems);
    const changed = changedKeys(this.counts, counts);
    this.counts = counts;
    const uris = changed.map((key) => this.uris.get(key)).filter((uri): uri is vscode.Uri => uri !== undefined);
    if (uris.length > 0) {
      this.changed.fire(uris);
    }
  }

  dispose(): void {
    if (this.recountTimer) {
      clearTimeout(this.recountTimer);
    }
    if (this.rebuildTimer) {
      clearTimeout(this.rebuildTimer);
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.changed.dispose();
  }
}

/** VS Code's own switch for problem decorations, honoured here too. */
function enabled(): boolean {
  return vscode.workspace.getConfiguration("problems.decorations").get<boolean>("enabled", true);
}

/** Registers the markers' decoration provider; dispose the result to remove it. */
export function registerProblemMarkers(onDidChangeSolution: (listener: () => void) => () => void): vscode.Disposable {
  const provider = new ProblemMarkerProvider(onDidChangeSolution);
  return vscode.Disposable.from(
    provider,
    vscode.window.registerFileDecorationProvider(provider),
    // Read-only view of the counts for the integration tests (hidden from the palette).
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.problemMarkers", () => provider.snapshot()),
  );
}
