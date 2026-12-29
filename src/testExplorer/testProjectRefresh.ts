// The decisions behind a refresh of the Test Explorer: which project items to keep, add, remove or
// rediscover, which test items a new discovery made obsolete, and holding changes back while a run
// is using the tree. Pure — no vscode — so it stays unit-testable.

/** What the tree was last built from, per test project. */
export interface ProjectSignature {
  /** Whether it runs on Microsoft.Testing.Platform. */
  mtp: boolean;
  /** The project file's text. */
  content: string;
}

export interface RefreshPlan {
  add: string[];
  remove: string[];
  /** Still there but changed: the item and its children stay, its discovery runs again. */
  changed: string[];
}

export function planRefresh(
  known: ReadonlyMap<string, ProjectSignature>,
  found: ReadonlyMap<string, ProjectSignature>,
): RefreshPlan {
  const plan: RefreshPlan = { add: [], remove: [...known.keys()].filter((id) => !found.has(id)), changed: [] };
  for (const [id, next] of found) {
    const previous = known.get(id);
    if (!previous) {
      plan.add.push(id);
    } else if (previous.mtp !== next.mtp || previous.content !== next.content) {
      plan.changed.push(id);
    }
  }
  return plan;
}

interface TreeNode<T> {
  id: string;
  children: { forEach(callback: (child: T) => void): void };
}

/**
 * The items below `root` that a discovery no longer reports: the topmost of each obsolete branch. A
 * discovered test keeps everything under it, since data-driven cases may only appear in a run.
 */
export function staleTestItems<T extends TreeNode<T>>(root: T, discovered: ReadonlySet<string>): T[] {
  const stale: T[] = [];
  // Returns whether the item stays, having collected what goes below it.
  const visit = (item: T): boolean => {
    if (discovered.has(item.id)) {
      return true;
    }
    const gone: T[] = [];
    let kept = false;
    item.children.forEach((child) => {
      if (visit(child)) {
        kept = true;
      } else {
        gone.push(child);
      }
    });
    if (kept) {
      stale.push(...gone);
    }
    return kept;
  };
  root.children.forEach((child) => {
    if (!visit(child)) {
      stale.push(child);
    }
  });
  return stale;
}

/** Postpones tasks while test runs are under way, and runs them when the last one has ended. */
export class RunGate {
  private active = 0;
  private readonly pending = new Set<() => void>();

  /** Marks a run as started; call the result when it has ended. */
  runStarted(): () => void {
    this.active++;
    let ended = false;
    return () => {
      if (ended) {
        return;
      }
      ended = true;
      if (--this.active === 0) {
        const tasks = [...this.pending];
        this.pending.clear();
        tasks.forEach((task) => task());
      }
    };
  }

  get busy(): boolean {
    return this.active > 0;
  }

  /** Runs `task` now, or after the runs. The same function queued twice runs once. */
  whenIdle(task: () => void): void {
    if (this.busy) {
      this.pending.add(task);
    } else {
      task();
    }
  }
}
