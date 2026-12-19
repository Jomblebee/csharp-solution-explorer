// Pure tree filtering for the Solution Explorer's file search. Generic over the node type and free of
// `vscode` imports, so the keep/prune rules are unit-testable without an extension host.

/** A fully walked tree: the roots and every node's children. Leaves have no entry (or an empty one). */
export interface IndexedTree<T> {
  roots: T[];
  childrenOf: Map<T, T[]>;
}

/** The part of an indexed tree that leads to matches. */
export interface FilteredTree<T> {
  roots: T[];
  /** Kept children per kept node; a kept node without kept children maps to `[]`. */
  childrenOf: Map<T, T[]>;
  /** Parent of every kept non-root node, for `TreeView.reveal`. */
  parentOf: Map<T, T>;
  /** Every node that matched itself, in tree order. */
  matches: T[];
}

/**
 * Keeps a node when it matches itself or any descendant does. A matching node keeps only its matching
 * descendants (a nesting parent like `Page.xaml` whose own name matches still drops non-matching
 * companions). Runs in memory over an already walked tree, so it is cheap enough for every keystroke.
 */
export function filterIndexedTree<T>(tree: IndexedTree<T>, matches: (node: T) => boolean): FilteredTree<T> {
  const result: FilteredTree<T> = {
    roots: [],
    childrenOf: new Map<T, T[]>(),
    parentOf: new Map<T, T>(),
    matches: [],
  };

  const keep = (nodes: readonly T[], parent: T | undefined): T[] => {
    const kept: T[] = [];
    for (const node of nodes) {
      const selfMatches = matches(node);
      if (selfMatches) {
        result.matches.push(node);
      }
      const keptChildren = keep(tree.childrenOf.get(node) ?? [], node);
      if (selfMatches || keptChildren.length > 0) {
        kept.push(node);
        result.childrenOf.set(node, keptChildren);
        if (parent !== undefined) {
          result.parentOf.set(node, parent);
        }
      }
    }
    return kept;
  };

  result.roots = keep(tree.roots, undefined);
  return result;
}
