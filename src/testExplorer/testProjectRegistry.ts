// Keeps the Test Explorer's project nodes — and the test items discovered below them — in sync with
// the workspace. One place for the four caches that all age together: which test projects exist,
// which of them run on MTP, which have their coverage package, and which have already been
// discovered. The two file watchers here are exactly what invalidates them, so they live alongside:
// a project file changing means "look which projects changed", a source edit means "this project's
// discovery is stale". Neither touches the tree under a running test run.
//
// The controller keeps the vscode wiring (handlers, run profiles); this holds the state it consults.

import * as vscode from "vscode";
import * as path from "node:path";
import { isUnderExcludedDir } from "../solutionExplorer/diskScanner.js";
import type { TargetProject } from "../solutionExplorer/workspaceProjects.js";
import { debounce, debounceCollect, type Debounced, type DebouncedCollector } from "../shared/debounce.js";
import { ensureCoveragePackages, type CoverageCandidate } from "./coverageProvisioning.js";
import { discoverMtpTests } from "./mtpRunner.js";
import { isMtpProject } from "./mtpProjectClassifier.js";
import { findTestProjects } from "./testProjects.js";
import { getActiveSolution } from "../solutionExplorer/activeSolution/activeSolution.js";
import { TestItemIndex, ensureMethodItem } from "./testItems.js";
import { RunGate, planRefresh, staleTestItems, type ProjectSignature } from "./testProjectRefresh.js";
import { errorText } from "../shared/errorText.js";

/** Collapse file-watcher event bursts (a save can fire several) into a single refresh/invalidate. */
const REFRESH_DEBOUNCE_MS = 300;

export class TestProjectRegistry implements vscode.Disposable {
  private readonly projectsById = new Map<string, TargetProject>();
  private readonly mtpById = new Map<string, boolean>();
  private readonly signatures = new Map<string, ProjectSignature>();
  // Project id → whether its restored graph provides the coverage package its runner needs (gates the
  // coverage flags). Filled lazily on the first coverage run, cleared whenever a project file changes.
  private readonly coveragePkgOkById = new Map<string, boolean>();
  private readonly discovered = new Set<string>();
  // Per method item: the raw MTP node and the fully-qualified name a filtered re-run needs.
  readonly index = new TestItemIndex();

  private readonly gate = new RunGate();
  /** A rebuild was asked for and has not happened yet. */
  private rebuildRequested = false;
  private latestScan = 0;
  private readonly refreshAfterRuns = (): void => void this.refresh();
  private readonly changedSources = new Set<string>();
  private readonly invalidateAfterRuns = (): void => {
    this.invalidateForFiles([...this.changedSources]);
    this.changedSources.clear();
  };

  private readonly projectWatcher: vscode.FileSystemWatcher;
  private readonly sourceWatcher: vscode.FileSystemWatcher;
  // Held as fields, not locals: disposing the watchers does not stop a trailing call already in
  // flight, which would then touch the disposed controller. `dispose` cancels both.
  private readonly debouncedRefresh: Debounced<[]>;
  private readonly debouncedInvalidate: DebouncedCollector<string>;
  /** Stops listening for a switch of the active solution. */
  private readonly stopFollowingSolution: () => void;

  constructor(
    private readonly controller: vscode.TestController,
    private readonly output: vscode.OutputChannel,
  ) {
    // A project added/removed/retargeted changes which test projects exist.
    this.debouncedRefresh = debounce(() => void this.refresh(), REFRESH_DEBOUNCE_MS);
    this.projectWatcher = vscode.workspace.createFileSystemWatcher("**/*.{csproj,fsproj,vbproj}");
    const onProjectEvent = (uri: vscode.Uri): void => {
      if (!isUnderExcludedDir(uri.fsPath)) {
        this.debouncedRefresh();
      }
    };
    this.projectWatcher.onDidCreate(onProjectEvent);
    this.projectWatcher.onDidDelete(onProjectEvent);
    this.projectWatcher.onDidChange(onProjectEvent);
    // Open Solution… / Switch Solution…: list the test projects of the new solution.
    this.stopFollowingSolution = getActiveSolution().onDidChange(() => this.debouncedRefresh());

    // Collecting rather than debouncing: saving two files at once is two events, and a plain debounce
    // would keep only the last path — leaving the other project on a stale discovery.
    this.debouncedInvalidate = debounceCollect(
      (paths: string[]) => {
        paths.forEach((fsPath) => this.changedSources.add(fsPath));
        this.gate.whenIdle(this.invalidateAfterRuns);
      },
      REFRESH_DEBOUNCE_MS,
    );
    this.sourceWatcher = vscode.workspace.createFileSystemWatcher("**/*.{cs,fs,vb}");
    // `createFileSystemWatcher` has no exclude argument, so build output has to be dropped here:
    // every build rewrites `obj/**/*.g.cs`, which would throw away the discovery we just built.
    const onSourceEvent = (uri: vscode.Uri): void => {
      if (!isUnderExcludedDir(uri.fsPath)) {
        this.debouncedInvalidate(uri.fsPath);
      }
    };
    this.sourceWatcher.onDidCreate(onSourceEvent);
    this.sourceWatcher.onDidDelete(onSourceEvent);
    this.sourceWatcher.onDidChange(onSourceEvent);
  }

  /**
   * Re-scans the workspace for test projects. Items of projects that are still there stay, with their
   * tests and results; `rebuild` (the refresh button) replaces the whole list instead. While tests
   * are running, the refresh waits for the run to end.
   */
  async refresh(rebuild = false): Promise<void> {
    this.rebuildRequested ||= rebuild;
    if (this.gate.busy) {
      this.gate.whenIdle(this.refreshAfterRuns);
      return;
    }
    const scan = ++this.latestScan;
    const projects = await findTestProjects();
    const signatures = new Map(
      await Promise.all(projects.map(async (p) => [p.uri.fsPath, await readSignature(p.uri)] as const)),
    );
    if (scan !== this.latestScan) {
      return; // a newer scan supersedes this one
    }
    // A run may have started while we were reading.
    if (this.gate.busy) {
      this.gate.whenIdle(this.refreshAfterRuns);
      return;
    }
    this.apply(projects, signatures);
  }

  /** Marks a test run as started; call the result when it has ended. */
  runStarted(): () => void {
    return this.gate.runStarted();
  }

  private apply(projects: TargetProject[], signatures: Map<string, ProjectSignature>): void {
    if (this.rebuildRequested) {
      this.rebuildRequested = false;
      this.controller.items.replace([]);
      this.projectsById.clear();
      this.mtpById.clear();
      this.signatures.clear();
      this.coveragePkgOkById.clear();
      this.discovered.clear();
      this.index.clear();
    }
    const plan = planRefresh(this.signatures, signatures);
    for (const id of plan.remove) {
      this.controller.items.delete(id);
      this.projectsById.delete(id);
      this.mtpById.delete(id);
      this.signatures.delete(id);
      this.coveragePkgOkById.delete(id);
      this.discovered.delete(id);
      this.index.forgetProject(id);
    }
    const changed = new Set(plan.changed);
    const added = new Set(plan.add);
    for (const project of projects) {
      const id = project.uri.fsPath;
      const signature = signatures.get(id)!;
      this.projectsById.set(id, project);
      this.signatures.set(id, signature);
      this.mtpById.set(id, signature.mtp);
      if (changed.has(id)) {
        this.coveragePkgOkById.delete(id);
        this.discovered.delete(id);
      }
      let item = this.controller.items.get(id);
      if (added.has(id) || !item) {
        item = this.controller.createTestItem(id, project.name, project.uri);
        this.controller.items.add(item);
      }
      item.label = project.name;
      item.canResolveChildren = signature.mtp; // only MTP projects can enumerate tests without a run
      if (changed.has(id)) {
        this.askAgain(id);
      }
    }
  }

  get(id: string): TargetProject | undefined {
    return this.projectsById.get(id);
  }

  isMtp(id: string): boolean {
    return this.mtpById.get(id) ?? false;
  }

  /** Whether the project's runner can collect coverage; only meaningful after `provisionCoverage`. */
  coverageSupported(id: string): boolean {
    return this.coveragePkgOkById.get(id) ?? false;
  }

  /**
   * Resolves (and, on the user's say-so, installs) the coverage package for the projects about to
   * run, caching the outcome per project. Returns whether the run should proceed.
   */
  provisionCoverage(runnable: CoverageCandidate[]): Promise<boolean> {
    return ensureCoveragePackages(runnable, this.coveragePkgOkById, this.mtpById);
  }

  /**
   * Discovers an MTP project's tests (once, cached until the project file or a source file
   * changes) and populates the tree.
   * Shared by resolveHandler (project expand) and the run handler, so a cold first run — before the
   * project was ever expanded — still has its test items in place instead of running incompletely.
   */
  async ensureDiscovered(item: vscode.TestItem, project: TargetProject, token: vscode.CancellationToken): Promise<void> {
    if (!this.isMtp(item.id) || this.discovered.has(item.id)) {
      return;
    }
    try {
      const nodes = await discoverMtpTests({ project, output: this.output, token });
      const context = { controller: this.controller, projectItem: item, project, index: this.index };
      const found = new Set(nodes.map((node) => ensureMethodItem(context, node).item.id));
      // Only now drop what is gone, so the tree never empties while the new list is being built.
      for (const stale of staleTestItems(item, found)) {
        this.index.forget(stale.id);
        stale.parent?.children.delete(stale.id);
      }
      this.discovered.add(item.id);
    } catch (err) {
      this.output.appendLine(`Discovery failed for ${project.name}: ${errorText(err)}`);
    }
  }

  /**
   * A source edit can add/remove/rename test methods, so the owning MTP project is discovered again on
   * its next expand or run. Its tests stay until then, with the results of the last run.
   */
  private invalidateForFiles(fileFsPaths: string[]): void {
    for (const [id, project] of this.projectsById) {
      if (!this.isMtp(id) || !this.discovered.has(id)) {
        continue;
      }
      const projectDir = path.dirname(project.uri.fsPath);
      const owned = fileFsPaths.some(
        (fsPath) => fsPath === projectDir || fsPath.startsWith(projectDir + path.sep),
      );
      if (!owned) {
        continue;
      }
      this.discovered.delete(id);
      this.askAgain(id);
    }
  }

  /** VS Code resolves an item's children once; only a changed flag makes it ask on the next expand. */
  private askAgain(id: string): void {
    const item = this.controller.items.get(id);
    if (item?.canResolveChildren) {
      item.canResolveChildren = false;
      item.canResolveChildren = true;
    }
  }

  dispose(): void {
    // Cancel before disposing: an event from the last 300 ms still has its trailing call armed, and
    // it would run against a controller that is already gone.
    this.debouncedRefresh.cancel();
    this.debouncedInvalidate.cancel();
    this.stopFollowingSolution();
    this.projectWatcher.dispose();
    this.sourceWatcher.dispose();
  }
}

/** Whether a project runs on Microsoft.Testing.Platform rather than classic VSTest, and its text. */
async function readSignature(uri: vscode.Uri): Promise<ProjectSignature> {
  try {
    const content = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    return { mtp: isMtpProject(content), content };
  } catch {
    return { mtp: false, content: "" };
  }
}
