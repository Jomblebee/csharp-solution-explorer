// Problem markers on the Solution Explorer's projects, solution folders and solution, like Visual
// Studio's Solution Explorer: a red (errors) or yellow (warnings) name and a dot, counted from every
// file below, also while the node is collapsed. Files and real folders already get VS Code's own
// problem decorations through their `file:` resourceUri; these nodes have URIs of their own
// (tree/treeNodeUris.ts), which this provider decorates. A file with nested files below it
// (Index.razor over Index.razor.cs) is marked with their problems too.

import * as path from "node:path";
import * as vscode from "vscode";
import { listDirectChildren } from "../diskScanner.js";
import { computeFileNesting } from "../tree/fileNesting.js";
import { getProjectRootDir, isLikelyCsproj } from "../parsers/csprojReader.js";
import { buildSolutionTree, parseNestedProjects, parseSolutionFile, SolutionTreeNode } from "../parsers/slnParser.js";
import { parseSlnxFile } from "../parsers/slnxParser.js";
import { getRootItems } from "../tree/solutionNodes.js";
import { ProjectTreeItem, SolutionTreeItem } from "../tree/treeItems.js";
import { projectNodeUri, solutionFolderNodeUri, solutionNodeUri } from "../tree/treeNodeUris.js";
import { timed } from "../../shared/perfStats.js";
import {
  changedKeys,
  describeCount,
  FileProblems,
  MarkerProject,
  nestedFileProblems,
  ProblemCount,
  projectFinder,
  rollUpFileProblems,
} from "./problemRollup.js";

/** Diagnostics arrive in bursts (a build, a full-solution analysis): count once per burst. */
const RECOUNT_DELAY_MS = 250;
/** Solution and project files change in bursts too (a branch switch, a restore). */
const REBUILD_DELAY_MS = 500;

export class ProblemMarkerProvider implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri[]>();
  readonly onDidChangeFileDecorations = this.changed.event;
  private readonly projectsChanged = new vscode.EventEmitter<void>();
  /** Fires when the projects were read anew, so `projectOf` may answer differently. */
  readonly onDidChangeProjects = this.projectsChanged.event;
  private ownerOf: (fsPath: string) => MarkerProject | undefined = () => undefined;

  private projects: MarkerProject[] = [];
  private counts = new Map<string, ProblemCount>();
  /** Problems of nested files, by the key of the file they are nested under. */
  private nestedCounts = new Map<string, ProblemCount>();
  /** Keys of files with problems of their own: VS Code already gives those a count. */
  private ownProblemKeys = new Set<string>();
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
          this.changed.fire(
            [...this.counts.keys(), ...this.nestedCounts.keys()]
              .map((key) => this.uris.get(key))
              .filter((uri) => uri !== undefined),
          );
        } else if (event.affectsConfiguration("csharpSolutionExplorer.fileNesting.enabled")) {
          this.scheduleRecount();
        }
      }),
    );
    void this.rebuildModel();
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (!enabled()) {
      return undefined;
    }
    const key = uri.toString();
    const count = this.counts.get(key);
    if (count) {
      return new vscode.FileDecoration("●", describeCount(count), color(count));
    }
    const nested = this.nestedCounts.get(key);
    if (nested) {
      // VS Code adds its own decoration of the file: its count when the file has problems of its own,
      // shown next to this one's badge ("1, ●"), so this one then leaves the badge out.
      const badge = this.ownProblemKeys.has(key) ? undefined : "●";
      return new vscode.FileDecoration(badge, `${describeCount(nested)} in nested files`, color(nested));
    }
    return undefined;
  }

  /** The name of the tree's project a file belongs to, or undefined outside every project. */
  projectOf(fsPath: string): string | undefined {
    return this.ownerOf(fsPath)?.name;
  }

  /** The current counts by node URI, for the integration tests. */
  snapshot(): Record<string, ProblemCount> {
    return Object.fromEntries([...this.nestedCounts, ...this.counts]);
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
    this.ownerOf = projectFinder(projects);
    this.recount();
    this.projectsChanged.fire();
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
    return {
      key: this.remember(projectNodeUri(csprojUri)),
      name: path.basename(csprojUri.fsPath, path.extname(csprojUri.fsPath)),
      rootDir: getProjectRootDir(csprojUri.fsPath),
      containers,
    };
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
    timed("Solution Explorer: problem markers recount", () => this.recountNow());
  }

  private recountNow(): void {
    this.recountTimer = undefined;
    // Counted per file first: a large repository has tens of thousands of problems in far fewer
    // files, and each file is then looked up (project, nesting) once.
    const files: FileProblems[] = [];
    const ownProblemKeys = new Set<string>();
    for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
      if (uri.scheme !== "file") {
        continue;
      }
      let errors = 0;
      let warnings = 0;
      for (const diagnostic of diagnostics) {
        if (diagnostic.severity === vscode.DiagnosticSeverity.Error) {
          errors++;
        } else if (diagnostic.severity === vscode.DiagnosticSeverity.Warning) {
          warnings++;
        }
      }
      if (errors + warnings > 0) {
        files.push({ fsPath: uri.fsPath, errors, warnings });
        ownProblemKeys.add(uri.toString());
      }
    }
    const counts = rollUpFileProblems(this.projects, files);
    const nestedCounts = new Map<string, ProblemCount>();
    for (const [fsPath, count] of nestedFileProblems(files, nestingParents())) {
      nestedCounts.set(this.remember(vscode.Uri.file(fsPath)), count);
    }
    // A file whose own problems came or went changes its badge too.
    const ownChanged = [...nestedCounts.keys()].filter((key) => this.ownProblemKeys.has(key) !== ownProblemKeys.has(key));
    const changed = [
      ...new Set([...changedKeys(this.counts, counts), ...changedKeys(this.nestedCounts, nestedCounts), ...ownChanged]),
    ];
    this.counts = counts;
    this.nestedCounts = nestedCounts;
    this.ownProblemKeys = ownProblemKeys;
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
    this.projectsChanged.dispose();
  }
}

function color(count: ProblemCount): vscode.ThemeColor {
  return new vscode.ThemeColor(count.errors > 0 ? "list.errorForeground" : "list.warningForeground");
}

/**
 * The tree's file nesting (tree/fileNesting.ts) as a lookup from a file to the file it is nested
 * under. Reads each folder once per recount, and only the folders of files with problems.
 */
function nestingParents(): (fsPath: string) => string | undefined {
  if (!vscode.workspace.getConfiguration("csharpSolutionExplorer").get<boolean>("fileNesting.enabled", true)) {
    return () => undefined;
  }
  const byFolder = new Map<string, Map<string, string>>();
  return (fsPath) => {
    const folder = path.dirname(fsPath);
    let parents = byFolder.get(folder);
    if (!parents) {
      parents = new Map();
      try {
        const entries = listDirectChildren(folder);
        const { childrenByParent } = computeFileNesting(entries);
        for (const [parentName, children] of childrenByParent) {
          const parent = entries.find((entry) => entry.kind === "file" && entry.name.toLowerCase() === parentName);
          if (parent) {
            for (const child of children) {
              parents.set(child.path, parent.path);
            }
          }
        }
      } catch {
        // A folder that went away nests nothing.
      }
      byFolder.set(folder, parents);
    }
    return parents.get(fsPath);
  };
}

/** VS Code's own switch for problem decorations, honoured here too. */
function enabled(): boolean {
  return vscode.workspace.getConfiguration("problems.decorations").get<boolean>("enabled", true);
}

/**
 * Registers the markers' decoration provider. Dispose `disposable` to remove it; `provider` also
 * answers which project a file belongs to (the Error List's Project column).
 */
export function registerProblemMarkers(onDidChangeSolution: (listener: () => void) => () => void): {
  provider: ProblemMarkerProvider;
  disposable: vscode.Disposable;
} {
  const provider = new ProblemMarkerProvider(onDidChangeSolution);
  const disposable = vscode.Disposable.from(
    provider,
    vscode.window.registerFileDecorationProvider(provider),
    // Read-only view of the counts for the integration tests (hidden from the palette).
    vscode.commands.registerCommand("csharpSolutionExplorer.internal.problemMarkers", () => provider.snapshot()),
  );
  return { provider, disposable };
}
