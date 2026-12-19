// The one owner of the active solution (docs/design/active-solution.md). Free of `vscode` so it is
// unit-tested with fakes; the extension wires the real workspace state, folders, discovery and
// settings in, and sets the start-page context key from `onDidChange`.

import {
  fromStoredSolution,
  resolveActiveSolution,
  resolveConfiguredSolution,
  toStoredSolution,
  type FolderRef,
  type Resolution,
} from "./activeSolutionRules.js";

/** Persisted choice of this workspace (a `StoredSolution`). */
export const ACTIVE_SOLUTION_KEY = "csharpSolutionExplorer.activeSolution";

/** The part of `vscode.Memento` the state needs (the extension passes `context.workspaceState`). */
export interface StateStore {
  get(key: string): unknown;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface ActiveSolutionDeps {
  store: StateStore;
  /** The workspace folders now. */
  folders: () => readonly FolderRef[];
  /** Solutions discovery finds now, absolute paths, shallowest first. */
  discover: () => Promise<readonly string[]>;
  /** The raw `csharpSolutionExplorer.solution` setting (with any legacy fallback already applied). */
  configured: () => unknown;
  exists: (file: string) => boolean;
}

type Listener = (resolution: Resolution) => void;

export class ActiveSolutionState {
  private resolution: Resolution = { kind: "none" };
  private readonly listeners = new Set<Listener>();
  /** Counts refreshes so an older one that finishes late cannot overwrite a newer answer. */
  private generation = 0;

  constructor(private readonly deps: ActiveSolutionDeps) {}

  /** The last answer of the rules; `none` until the first `refresh`. */
  get current(): Resolution {
    return this.resolution;
  }

  /** The active solution's path, or undefined while none is active (no solution, or a choice pending). */
  get activeSolution(): string | undefined {
    return this.resolution.kind === "active" ? this.resolution.solution : undefined;
  }

  /** Whether the user has to pick a solution first (the start page). */
  get choicePending(): boolean {
    return this.resolution.kind === "choose";
  }

  /**
   * Re-applies the rules: at activation, and whenever solutions, folders or settings may have
   * changed. Fires `onDidChange` only when the answer is different.
   */
  async refresh(): Promise<Resolution> {
    const generation = ++this.generation;
    const candidates = await this.deps.discover();
    if (generation !== this.generation) {
      return this.resolution;
    }
    const folders = this.deps.folders();
    const next = resolveActiveSolution({
      candidates,
      remembered: fromStoredSolution(this.deps.store.get(ACTIVE_SOLUTION_KEY), folders),
      configured: resolveConfiguredSolution(this.deps.configured(), folders),
      exists: this.deps.exists,
    });
    this.apply(next);
    return this.resolution;
  }

  /** The solutions to offer in Open Solution… / Switch Solution…, shallowest first. */
  candidates(): Promise<readonly string[]> {
    return this.deps.discover();
  }

  /**
   * Makes `file` the active solution and remembers it for this workspace. The setting is never
   * written: it is the repository's default, the remembered choice is personal.
   */
  async switchTo(file: string): Promise<void> {
    this.generation++; // a refresh still in flight must not undo the user's pick
    await this.deps.store.update(ACTIVE_SOLUTION_KEY, toStoredSolution(file, this.deps.folders()));
    this.apply({ kind: "active", solution: file, reason: "remembered" });
  }

  /** Listens for changes of the answer; returns a function that stops listening. */
  onDidChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private apply(next: Resolution): void {
    if (sameResolution(this.resolution, next)) {
      return;
    }
    this.resolution = next;
    for (const listener of [...this.listeners]) {
      listener(next);
    }
  }
}

function sameResolution(a: Resolution, b: Resolution): boolean {
  if (a.kind === "active" && b.kind === "active") {
    return a.solution === b.solution;
  }
  if (a.kind === "choose" && b.kind === "choose") {
    return a.candidates.length === b.candidates.length && a.candidates.every((c, i) => c === b.candidates[i]);
  }
  return a.kind === b.kind;
}
