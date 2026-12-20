import * as fs from "node:fs";
import * as path from "node:path";
import { isBuildOutputDirName } from "./buildOutputDirs.js";

export interface ScannedEntry {
  kind: "folder" | "file";
  name: string;
  path: string;
}

/** Excluded besides build output (`bin`, `obj`, `bin.*`, `obj.*`, see buildOutputDirs.ts). */
export const DEFAULT_EXCLUDED_DIR_NAMES: readonly string[] = ["node_modules"];

export function shouldExcludeDir(
  dirName: string,
  excluded: readonly string[] = DEFAULT_EXCLUDED_DIR_NAMES,
): boolean {
  return dirName.startsWith(".") || isBuildOutputDirName(dirName) || excluded.includes(dirName);
}

/**
 * Directory names no watcher should react to besides build output, mirroring
 * `DEFAULT_DISCOVERY_EXCLUDES` used with `findFiles`.
 */
const UNWATCHED_DIR_NAMES: readonly string[] = [...DEFAULT_EXCLUDED_DIR_NAMES, ".git", ".vs"];

/**
 * Whether any segment of `fsPath` is a build-output or tooling directory. `createFileSystemWatcher`
 * takes no exclude pattern, so a watcher has to drop those events itself — otherwise a build's own
 * generated sources (`obj/**\/*.g.cs`, `*.AssemblyInfo.cs`) look like user edits.
 *
 * Name-based rather than reusing `shouldExcludeDir`'s dot-prefix rule: a repository checked out
 * below a hidden directory must still be watched.
 */
export function isUnderExcludedDir(fsPath: string): boolean {
  return fsPath
    .split(/[\\/]/)
    .some((segment) => isBuildOutputDirName(segment) || UNWATCHED_DIR_NAMES.includes(segment));
}

/**
 * Lists the direct children of a single directory level (non-recursive — matches
 * how TreeDataProvider.getChildren is called, once per expanded node), excluding
 * build output (bin, obj, bin.*, obj.*), node_modules and hidden directories. Folders sorted before files, each group
 * alphabetically (case-insensitive).
 */
export function listDirectChildren(dirPath: string): ScannedEntry[] {
  const dirents = fs.readdirSync(dirPath, { withFileTypes: true });

  const entries: ScannedEntry[] = [];
  for (const dirent of dirents) {
    const isDirectory = dirent.isDirectory();
    if (isDirectory && shouldExcludeDir(dirent.name)) {
      continue;
    }
    entries.push({
      kind: isDirectory ? "folder" : "file",
      name: dirent.name,
      path: path.join(dirPath, dirent.name),
    });
  }

  entries.sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "folder" ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  return entries;
}

/**
 * Recursively walks `rootDir` (skipping bin/obj/node_modules/hidden directories, same as
 * `listDirectChildren`), returning every file as a POSIX-style path relative to `rootDir`.
 * Used for MSBuild glob resolution, which needs the full file set regardless of which
 * folders are currently expanded in the tree.
 */
export function listAllFilesRecursive(rootDir: string): string[] {
  const results: string[] = [];

  const walk = (dirPath: string, relativePrefix: string) => {
    const dirents = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const dirent of dirents) {
      if (dirent.isDirectory()) {
        if (shouldExcludeDir(dirent.name)) {
          continue;
        }
        walk(path.join(dirPath, dirent.name), `${relativePrefix}${dirent.name}/`);
      } else {
        results.push(`${relativePrefix}${dirent.name}`);
      }
    }
  };

  walk(rootDir, "");
  return results;
}
