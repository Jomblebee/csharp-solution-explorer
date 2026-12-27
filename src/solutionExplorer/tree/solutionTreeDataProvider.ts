import * as vscode from "vscode";
import { contentShapesTree } from "../fsPathUtils.js";
import { count, timedAsync } from "../../shared/perfStats.js";
import { DependencyTreeResolver } from "./dependencyTree.js";
import { ProjectFileTreeBuilder } from "./projectFileTree.js";
import { getProjectItems, getRootItems, nodesToTreeItems } from "./solutionNodes.js";
import { findTreeItem } from "./treeReveal.js";
import { matchesFileName, normalizeSearchQuery } from "../search/fileNameMatch.js";
import { FilteredTree, filterIndexedTree, IndexedTree } from "../search/treeFilter.js";
import { isUnderExcludedDir } from "../diskScanner.js";
import { parseNestedProjects } from "../parsers/slnParser.js";
import { affectsDiscovery } from "../solutionDiscovery.js";
import { ProjectInfo } from "../types.js";
import {
  DependenciesTreeItem,
  DependencyCategoryTreeItem,
  FileTreeItem,
  isFileNode,
  FolderTreeItem,
  NestedFileTreeItem,
  PackageReferenceTreeItem,
  ProjectReferenceTreeItem,
  ProjectTreeItem,
  SolutionExplorerTreeItem,
  SolutionFolderTreeItem,
  SolutionTreeItem,
} from "./treeItems.js";

const REFRESH_DEBOUNCE_MS = 300;
/** A reload waits this long for a running reveal; one that never ends must not leave the tree outdated. */
const REVEAL_TIMEOUT_MS = 5_000;
/**
 * Up to this many matches the filtered tree opens fully expanded. Beyond it the containers stay
 * collapsed: rendering thousands of expanded rows for a one-letter filter would stall the view.
 */
export const SEARCH_EXPAND_LIMIT = 300;

/** Progress of the file search that filters the Solution Explorer while it is active. */
export interface SolutionFileSearchStatus {
  /** The active filter ("" once cleared). */
  query: string;
  state: "building" | "ready" | "cleared";
  /** Matched files in the latest completed run (0 while building or after a clear). */
  matchCount: number;
}

export class SolutionTreeDataProvider implements vscode.TreeDataProvider<SolutionExplorerTreeItem>, vscode.Disposable {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<SolutionExplorerTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private readonly watcher: vscode.FileSystemWatcher;
  private readonly workspaceFoldersListener: vscode.Disposable;
  private readonly configurationListener: vscode.Disposable;
  private refreshTimeout: NodeJS.Timeout | undefined;

  private readonly dependencies = new DependencyTreeResolver();
  private readonly files = new ProjectFileTreeBuilder();

  /** Parent pointer per tree item, recorded as children are produced, so `getParent` (and therefore
   * `TreeView.reveal`) can walk from a leaf back up to the root. */
  private readonly parentMap = new WeakMap<SolutionExplorerTreeItem, SolutionExplorerTreeItem>();

  private readonly _onDidChangeSearchStatus = new vscode.EventEmitter<SolutionFileSearchStatus>();
  /** Reports the file search's lifecycle so the view can show status and reveal matches. */
  readonly onDidChangeSearchStatus = this._onDidChangeSearchStatus.event;

  /** Active file-search filter ("" when the tree is unfiltered). */
  private searchQuery = "";
  /** Monotonic token that turns a superseded search run (typing, refresh) into a no-op. */
  private searchRunId = 0;
  /**
   * The whole searchable tree, walked once and reused for every keystroke of a search. Dropped on a
   * relevant file change and when the search is cleared.
   */
  private searchIndex: Promise<IndexedTree<SolutionExplorerTreeItem>> | undefined;
  /** The filtered view of `searchIndex` for `searchQuery`. */
  private searchResult: FilteredTree<SolutionExplorerTreeItem> | undefined;
  /** Bumped per search result; part of the search-mode ids, so every result opens in its own state. */
  private searchGeneration = 0;
  /** Search-mode copies of the tree items, per search result. */
  private searchItems = new WeakMap<SolutionExplorerTreeItem, vscode.TreeItem>();
  /** Whether a change outside bin/obj/.git/.vs arrived since the last debounced refresh. */
  private sourceChanged = false;

  private viewVisible = false;
  /** Whether to reload the tree when the view is shown; also true for the first time. */
  private reloadWhenShown = true;
  private runningReveals = 0;
  private lastReveal: Promise<void> = Promise.resolve();
  /** Set while a reload waits for the running reveals. */
  private waitingReload: NodeJS.Timeout | undefined;

  constructor() {
    this.watcher = vscode.workspace.createFileSystemWatcher("**/*");
    this.watcher.onDidCreate((uri) => this.scheduleRefresh(uri));
    // A reload breaks menu commands that are chosen while it runs (see registerNodeCommand).
    this.watcher.onDidChange((uri) => contentShapesTree(uri.fsPath) && this.scheduleRefresh(uri));
    this.watcher.onDidDelete((uri) => this.scheduleRefresh(uri));

    this.workspaceFoldersListener = vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh());
    this.configurationListener = vscode.workspace.onDidChangeConfiguration((event) => {
      if (affectsDiscovery(event)) {
        this.refresh();
      }
    });
  }

  private scheduleRefresh(uri: vscode.Uri): void {
    if (!isUnderExcludedDir(uri.fsPath)) {
      this.sourceChanged = true;
      count("Solution Explorer: file events (source)");
    } else {
      count("Solution Explorer: file events (bin, obj, .git, .vs)");
    }
    if (this.refreshTimeout) {
      clearTimeout(this.refreshTimeout);
    }
    this.refreshTimeout = setTimeout(() => {
      const sourceChanged = this.sourceChanged;
      this.sourceChanged = false;
      this.files.clearCaches();
      this.dependencies.clearCaches();
      // A build writes bin/obj continuously. The search tree holds no Dependencies and no bin/obj
      // files, so while it is showing, only a source change is worth re-walking the solution for.
      if (this.searchQuery && !sourceChanged) {
        return;
      }
      this.refresh();
    }, REFRESH_DEBOUNCE_MS);
  }

  refresh(): void {
    count("Solution Explorer: whole tree refreshed");
    if (this.searchQuery) {
      // The tree shows a filtered snapshot: re-walk against fresh data instead of firing an
      // unfiltered update.
      this.searchIndex = undefined;
      void this.runSearch(this.searchQuery);
      return;
    }
    this.reloadView();
  }

  /**
   * Tells VS Code to load the tree again, but not before the view is shown. A hidden view would load
   * it on showing, without `TreeView.reveal` waiting for that. When both then ask for the same
   * children, VS Code drops the view's request: that node stays empty, and nothing below it can be
   * revealed or selected until the next reload. For the same reason a reload waits for a running reveal;
   * a reveal that starts after the reload waits for it in VS Code.
   */
  private reloadView(): void {
    if (this.runningReveals > 0) {
      this.waitingReload ??= setTimeout(() => this.reloadNow(), REVEAL_TIMEOUT_MS);
      return;
    }
    this.reloadNow();
  }

  private reloadNow(): void {
    clearTimeout(this.waitingReload);
    this.waitingReload = undefined;
    this.reloadWhenShown = !this.viewVisible;
    if (this.viewVisible) {
      this._onDidChangeTreeData.fire();
    }
  }

  /**
   * `TreeView.reveal` for this tree. Use it instead of the original, so no reload gets in its way, nor
   * another reveal: of two at once, VS Code drops one.
   */
  async reveal(
    treeView: vscode.TreeView<SolutionExplorerTreeItem>,
    item: SolutionExplorerTreeItem,
    options: Parameters<typeof treeView.reveal>[1],
  ): Promise<void> {
    this.runningReveals++;
    const reveal = this.lastReveal.then(() => treeView.reveal(item, options));
    this.lastReveal = reveal.catch(() => undefined);
    try {
      await reveal;
    } finally {
      this.runningReveals--;
      if (this.runningReveals === 0 && this.waitingReload) {
        this.reloadNow();
      }
    }
  }

  /** Must be called before anything is revealed in a view that was just shown. */
  setViewVisible(visible: boolean): void {
    this.viewVisible = visible;
    if (visible && this.reloadWhenShown) {
      this.reloadView();
    }
  }

  getTreeItem(element: SolutionExplorerTreeItem): vscode.TreeItem {
    return this.searchQuery && this.searchResult ? this.searchTreeItem(element, this.searchResult) : element;
  }

  /**
   * The search-mode copy of an item: same label, icon, context value and command, but a different id
   * and an explicit expansion state. VS Code applies `collapsibleState` only to ids it has not seen,
   * so a fresh id per result is what lets the whole filtered tree arrive expanded in one render —
   * instead of revealing match after match — and leaves the normal tree's own expansion untouched.
   * Commands still receive the original element, not this copy.
   */
  private searchTreeItem(
    element: SolutionExplorerTreeItem,
    result: FilteredTree<SolutionExplorerTreeItem>,
  ): vscode.TreeItem {
    const cached = this.searchItems.get(element);
    if (cached) {
      return cached;
    }
    const hasChildren = (result.childrenOf.get(element)?.length ?? 0) > 0;
    const expand = result.matches.length <= SEARCH_EXPAND_LIMIT;
    const item: vscode.TreeItem = Object.assign(new vscode.TreeItem(element.label ?? ""), element, {
      id: element.id ? `search${this.searchGeneration}::${element.id}` : undefined,
      collapsibleState: !hasChildren
        ? vscode.TreeItemCollapsibleState.None
        : expand
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed,
    });
    this.searchItems.set(element, item);
    return item;
  }

  getParent(element: SolutionExplorerTreeItem): SolutionExplorerTreeItem | undefined {
    if (this.searchQuery) {
      return this.searchResult?.parentOf.get(element);
    }
    return this.parentMap.get(element);
  }

  /**
   * Filters the Solution Explorer by file name, Visual Studio style: while the filter is non-empty the
   * tree shows only files whose name contains it, with the containers leading to them. An empty filter
   * restores the full tree.
   */
  setSearchFilter(filter: string): void {
    const query = normalizeSearchQuery(filter);
    if (query === this.searchQuery) {
      return;
    }
    this.searchQuery = query;
    if (!query) {
      this.searchRunId++;
      this.searchIndex = undefined;
      this.searchResult = undefined;
      this._onDidChangeSearchStatus.fire({ query: "", state: "cleared", matchCount: 0 });
      this.reloadView();
      return;
    }
    void this.runSearch(query);
  }

  private async runSearch(query: string): Promise<void> {
    const runId = ++this.searchRunId;
    const indexing = this.searchIndex === undefined;
    if (indexing) {
      this._onDidChangeSearchStatus.fire({ query, state: "building", matchCount: 0 });
    }
    try {
      this.searchIndex ??= this.buildSearchIndex();
      const index = await this.searchIndex;
      if (runId !== this.searchRunId) {
        return; // a newer filter or refresh superseded this run
      }
      this.searchGeneration++;
      this.searchItems = new WeakMap();
      this.searchResult = filterIndexedTree(
        index,
        (item) =>
          isFileNode(item) && matchesFileName(query, item.entry.name),
      );
      this._onDidChangeSearchStatus.fire({ query, state: "ready", matchCount: this.searchResult.matches.length });
      this.reloadView();
    } catch {
      if (runId !== this.searchRunId) {
        return;
      }
      // Keep whatever the tree last showed; a refresh or a clear recovers.
      this.searchIndex = undefined;
      this._onDidChangeSearchStatus.fire({ query, state: "ready", matchCount: 0 });
    }
  }

  /**
   * Walks the whole unfiltered tree once. Containers that can never hold files (Dependencies and its
   * sub-trees) are pruned without being walked.
   */
  private async buildSearchIndex(): Promise<IndexedTree<SolutionExplorerTreeItem>> {
    const childrenOf = new Map<SolutionExplorerTreeItem, SolutionExplorerTreeItem[]>();
    // Siblings are walked concurrently, so the per-project reads (the .csproj, the solution file)
    // overlap instead of queueing one project after another.
    const walk = async (items: SolutionExplorerTreeItem[]): Promise<SolutionExplorerTreeItem[]> => {
      const kept = items.filter((item) => item instanceof FileTreeItem || isSearchableContainer(item));
      await Promise.all(
        kept
          .filter((item) => !(item instanceof FileTreeItem))
          .map(async (item) => childrenOf.set(item, await walk(await this.computeChildren(item)))),
      );
      return kept;
    };
    return { roots: await walk(await this.computeChildren(undefined)), childrenOf };
  }

  async getChildren(element?: SolutionExplorerTreeItem): Promise<SolutionExplorerTreeItem[]> {
    if (this.searchQuery) {
      if (!element) {
        return this.searchResult?.roots ?? [];
      }
      return this.searchResult?.childrenOf.get(element) ?? [];
    }
    const kind = element ? element.constructor.name.replace(/TreeItem$/, "") : "root";
    const children = await timedAsync(`Solution Explorer: children of ${kind}`, () => this.computeChildren(element));
    if (element) {
      for (const child of children) {
        this.parentMap.set(child, element);
      }
    }
    return children;
  }

  private async computeChildren(element?: SolutionExplorerTreeItem): Promise<SolutionExplorerTreeItem[]> {
    if (!element) {
      return getRootItems();
    }
    if (element instanceof SolutionTreeItem) {
      return getProjectItems(element.info);
    }
    if (element instanceof SolutionFolderTreeItem) {
      const nesting = element.info.isVirtual
        ? new Map<string, string>()
        : parseNestedProjects(new TextDecoder().decode(await vscode.workspace.fs.readFile(element.info.solutionUri)));
      return nodesToTreeItems(
        element.info.children,
        element.info.solutionDir,
        element.info.solutionUri,
        nesting,
        element.info.stableId,
      );
    }
    if (element instanceof ProjectTreeItem) {
      return this.getProjectChildren(element.info);
    }
    if (element instanceof DependenciesTreeItem) {
      const info = await this.dependencies.getDependenciesInfo(element.project);
      return this.dependencies.getDependencyCategories(info);
    }
    if (element instanceof DependencyCategoryTreeItem) {
      return this.dependencies.getCategoryChildren(element.info.category, element.info.dependencies);
    }
    if (element instanceof PackageReferenceTreeItem) {
      return (element.info.dependencies ?? []).map((info) => new PackageReferenceTreeItem(info));
    }
    if (element instanceof ProjectReferenceTreeItem) {
      return this.dependencies.expandProjectReference(element.info);
    }
    if (element instanceof FolderTreeItem) {
      return this.files.getFsChildren(element.entry.uri, element.projectRootUri, element.excludedPaths);
    }
    if (element instanceof NestedFileTreeItem) {
      return element.companions.map((c) => new FileTreeItem(c));
    }
    return [];
  }

  /**
   * Resolves the tree item for a file/folder URI by walking the live tree from the roots down, so the
   * returned instance (and its recorded parents) can be handed to `TreeView.reveal`. Returns
   * `undefined` when the path lies outside every project. Populates `parentMap` along the way.
   */
  async findTreeItem(uri: vscode.Uri): Promise<SolutionExplorerTreeItem | undefined> {
    return findTreeItem((element) => this.getChildren(element), uri);
  }

  private async getProjectChildren(info: ProjectInfo): Promise<SolutionExplorerTreeItem[]> {
    const excludedPaths = await this.files.getExcludedPaths(info);
    // Hide the project's own .csproj from the file list; it's opened via the node's
    // "Open in Editor" context-menu command instead of appearing as a child file.
    return [
      new DependenciesTreeItem(info),
      ...this.files.getFsChildren(info.rootDir, info.rootDir, excludedPaths, info.uri.fsPath),
    ];
  }

  dispose(): void {
    if (this.refreshTimeout) {
      clearTimeout(this.refreshTimeout);
    }
    clearTimeout(this.waitingReload);
    this.waitingReload = undefined;
    this.watcher.dispose();
    this.workspaceFoldersListener.dispose();
    this.configurationListener.dispose();
    this._onDidChangeTreeData.dispose();
    this._onDidChangeSearchStatus.dispose();
  }
}

/** Containers whose descendants can be files. Every other kind (Dependencies and its sub-trees) is
 * file-free and dropped from a search without being walked. */
function isSearchableContainer(item: SolutionExplorerTreeItem): boolean {
  return (
    item instanceof SolutionTreeItem ||
    item instanceof SolutionFolderTreeItem ||
    item instanceof ProjectTreeItem ||
    item instanceof FolderTreeItem ||
    item instanceof NestedFileTreeItem
  );
}
