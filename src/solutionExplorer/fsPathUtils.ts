import * as path from "node:path";
import { resolveCopyNames } from "./nestedGroup.js";

/** True when `candidate` is `base` itself or a path nested below it. */
export function isInsideOrEqual(candidate: string, base: string): boolean {
  if (candidate === base) {
    return true;
  }
  return candidate.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
}

/**
 * Picks the project root that owns `target` — the longest root path that contains the target.
 * Returns `undefined` when the target lives outside every given project root.
 */
export function pickOwningProjectPath(rootPaths: string[], target: string): string | undefined {
  let best: string | undefined;
  for (const root of rootPaths) {
    if (isInsideOrEqual(target, root) && (best === undefined || root.length > best.length)) {
      best = root;
    }
  }
  return best;
}

/** Renders `toPath` relative to `fromDir` with forward slashes, regardless of platform separator. */
export function toPosixRelative(fromDir: string, toPath: string): string {
  return path.relative(fromDir, toPath).split(path.sep).join("/");
}

export function basenameWithoutExtension(fsPath: string): string {
  const base = fsPath.split(/[/\\]/).pop() ?? fsPath;
  return base.replace(/\.[^.]+$/, "");
}

/**
 * Resolves the name a copy should get in the target directory. Keeps the original name when it's
 * free; otherwise appends " copy", " copy 2", … before the extension (Visual Studio / Explorer style).
 * `exists` reports whether a given candidate name is already taken in the target directory.
 */
export function resolveCopyDestName(
  name: string,
  isDirectory: boolean,
  exists: (candidate: string) => boolean,
): string {
  return resolveCopyNames([name], isDirectory, exists)[0];
}

/**
 * Whether a change of this file's content can change what the Solution Explorer shows: solution and
 * project files with their imports, restored packages and the ignore rules. Any other file shows up
 * with its name only, so saving it needs no reload of the tree.
 */
export function contentShapesTree(fsPath: string): boolean {
  return /\.(sln|slnx|slnf|\w*proj|props|targets|projitems)$|(^|[\\/])(\.gitignore|project\.assets\.json|packages\.config|info[\\/]exclude)$/i.test(fsPath);
}
