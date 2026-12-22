// A file and the files nested under it (`X.razor` with `X.razor.cs`) are one unit, as in Visual
// Studio. The naming and the all-or-nothing rules for such a group; no `vscode` import, no IO.

import * as path from "node:path";

/** Splits a name into stem + extension. Directories (and dotfiles) have no extension. */
function splitName(name: string, isDirectory: boolean): { stem: string; ext: string } {
  const dot = name.lastIndexOf(".");
  return isDirectory || dot <= 0 ? { stem: name, ext: "" } : { stem: name.slice(0, dot), ext: name.slice(dot) };
}

/**
 * The names the copies of a group get, the parent's name first. All keep their names when every one
 * is free; otherwise " copy", " copy 2", … goes behind the parent's stem in all of them, so that
 * `X copy.razor.cs` still nests under `X copy.razor`.
 */
export function resolveCopyNames(names: readonly string[], isDirectory: boolean, exists: (name: string) => boolean): string[] {
  const { stem } = splitName(names[0], isDirectory);
  for (let i = 0; ; i++) {
    const suffix = i === 0 ? "" : i === 1 ? " copy" : ` copy ${i}`;
    const candidates = names.map((name) => {
      // Every nesting rule's child starts with the parent's stem.
      const at = name.toLowerCase().startsWith(stem.toLowerCase()) ? stem.length : splitName(name, isDirectory).stem.length;
      return name.slice(0, at) + suffix + name.slice(at);
    });
    if (!candidates.some(exists)) {
      return candidates;
    }
  }
}

/** A selected entry with the files nested under it, by path. */
export interface PathGroup {
  path: string;
  companions?: readonly { path: string }[];
}

/** The groups without the ones another one already covers: a nested file selected with its parent. */
export function dropCovered<T extends PathGroup>(groups: readonly T[]): T[] {
  const nested = new Set(groups.flatMap((group) => (group.companions ?? []).map((companion) => companion.path)));
  return groups.filter((group, i) => !nested.has(group.path) && groups.findIndex((other) => other.path === group.path) === i);
}

export interface Transfer {
  from: string;
  to: string;
}

const quoted = (files: readonly string[]): string => files.map((file) => `'${path.basename(file)}'`).join(", ");
const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Runs every step; when one fails, the ones already done are undone and the error says what is left. */
export async function transferAll(
  steps: readonly Transfer[],
  transfer: (step: Transfer) => Promise<void>,
  undo: (step: Transfer) => Promise<void>,
): Promise<void> {
  const done: Transfer[] = [];
  try {
    for (const step of steps) {
      await transfer(step);
      done.push(step);
    }
  } catch (err) {
    const left: string[] = [];
    for (const step of done.reverse()) {
      await undo(step).catch(() => left.push(step.to));
    }
    const rest = left.length > 0 ? ` Could not be undone: ${quoted(left)}.` : "";
    throw new Error(`${reason(err)}.${rest}`);
  }
}

/** Deletes the files in order; a failure names the ones that are still there. */
export async function deleteAll(files: readonly string[], remove: (file: string) => Promise<void>): Promise<void> {
  for (const [i, file] of files.entries()) {
    try {
      await remove(file);
    } catch (err) {
      throw new Error(`Could not delete ${quoted([file])}: ${reason(err)}. Still there: ${quoted(files.slice(i))}.`);
    }
  }
}

export function nestedDeleteMessage(name: string, nested: readonly string[]): string {
  return `Delete '${name}' and its nested files ${quoted(nested)}? The files will be moved to the trash.`;
}

/** The nested files that follow a rename of their parent: those named after it (`X.razor.cs`). */
export function companionRenames(parent: Transfer, companions: readonly string[]): Transfer[] {
  const prefix = `${path.basename(parent.from)}.`.toLowerCase();
  return companions
    .filter((file) => path.basename(file).toLowerCase().startsWith(prefix))
    .map((from) => ({ from, to: parent.to + path.basename(from).slice(prefix.length - 1) }));
}

/**
 * Whether the document now at `file` already had unsaved changes before `rename`. A renamed file, one
 * in a renamed folder and a nested file named after its parent are looked up under their old path.
 */
export function wasDirtyBefore(file: string, dirtyBefore: ReadonlySet<string>, rename: Transfer): boolean {
  const moved = file === rename.to || file.startsWith(rename.to + path.sep) || file.startsWith(`${rename.to}.`);
  return dirtyBefore.has(file) || (moved && dirtyBefore.has(rename.from + file.slice(rename.to.length)));
}
