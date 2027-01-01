import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { isInsideOrEqual } from "./fsPathUtils.js";
import { dropCovered, resolveCopyNames, transferAll } from "./nestedGroup.js";
import { FsEntry, FsGroup } from "./types.js";

export interface FsOpResult {
  /** True when at least one entry was moved/copied, so the tree should refresh. */
  changed: boolean;
  errors: string[];
}

const groupsOf = (entries: FsGroup[]) =>
  dropCovered(entries.map((entry) => ({ entry, path: entry.uri.fsPath, companions: entry.companions?.map((c) => ({ path: c.uri.fsPath })) }))).map(
    ({ entry }) => entry,
  );
const membersOf = (entry: FsGroup): FsEntry[] => [entry, ...(entry.companions ?? [])];
const uri = (file: string): vscode.Uri => vscode.Uri.file(file);

/**
 * Moves the given files/folders into `targetDir` on disk (via rename), each with its nested files.
 * Callers are expected to have already filtered out entries that are already in the target directory.
 * A folder cannot be moved into itself or a descendant. A name collision of any file of a group
 * leaves the whole group in place and reports an error.
 */
export async function moveEntriesInto(entries: FsGroup[], targetDir: vscode.Uri): Promise<FsOpResult & { moved: string[] }> {
  const errors: string[] = [];
  const moved: string[] = [];

  for (const entry of groupsOf(entries)) {
    if (entry.kind === "folder" && isInsideOrEqual(targetDir.fsPath, entry.uri.fsPath)) {
      errors.push(`'${entry.name}' cannot be moved into itself.`);
      continue;
    }
    const steps = membersOf(entry).map((member) => ({ from: member.uri.fsPath, to: path.join(targetDir.fsPath, member.name) }));
    const taken = steps.find((step) => fs.existsSync(step.to));
    if (taken) {
      errors.push(`'${entry.name}' could not be moved: '${path.basename(taken.to)}' already exists.`);
      continue;
    }
    try {
      await transferAll(
        steps,
        async ({ from, to }) => vscode.workspace.fs.rename(uri(from), uri(to), { overwrite: false }),
        async ({ from, to }) => vscode.workspace.fs.rename(uri(to), uri(from), { overwrite: false }),
      );
      moved.push(...steps.map((step) => step.to));
    } catch (err) {
      errors.push(`'${entry.name}' could not be moved: ${errorText(err)}`);
    }
  }

  return { changed: moved.length > 0, moved, errors };
}

/**
 * Copies the given files/folders into `targetDir` on disk (recursively for folders), each with its
 * nested files. When a name is already taken, free " copy" names are used instead of overwriting. A
 * folder cannot be copied into itself or a descendant.
 */
export async function copyEntriesInto(entries: FsGroup[], targetDir: vscode.Uri): Promise<FsOpResult> {
  const errors: string[] = [];
  let changed = false;

  for (const entry of groupsOf(entries)) {
    if (entry.kind === "folder" && isInsideOrEqual(targetDir.fsPath, entry.uri.fsPath)) {
      errors.push(`'${entry.name}' cannot be copied into itself.`);
      continue;
    }
    const members = membersOf(entry);
    const names = resolveCopyNames(
      members.map((member) => member.name),
      entry.kind === "folder",
      (candidate) => fs.existsSync(path.join(targetDir.fsPath, candidate)),
    );
    try {
      await transferAll(
        members.map((member, i) => ({ from: member.uri.fsPath, to: path.join(targetDir.fsPath, names[i]) })),
        async ({ from, to }) => vscode.workspace.fs.copy(uri(from), uri(to), { overwrite: false }),
        // Only removes what this paste has just created.
        async ({ to }) => vscode.workspace.fs.delete(uri(to), { recursive: true }),
      );
      changed = true;
    } catch (err) {
      errors.push(`'${entry.name}' could not be copied: ${errorText(err)}`);
    }
  }

  return { changed, errors };
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
