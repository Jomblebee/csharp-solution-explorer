// Drops the files git ignores from what discovery found, so the Solution Explorer, the language
// server's solution pick, the Test Explorer and the NuGet manager do not show copies of the repository
// that live in ignored folders: git worktrees under `.claude/worktrees`, backups under `artifacts/`.
// Git itself answers (`git check-ignore`), so every rule counts exactly as it does for `git status`:
// nested .gitignore files, negations, .git/info/exclude and the user's global excludes. Kept free of
// `vscode` so it can be unit-tested; `solutionDiscovery.ts` decides when to apply it.

import { spawn } from "node:child_process";
import * as path from "node:path";

export interface GitResult {
  /** The process exit code; `undefined` when git could not be started or was stopped. */
  code: number | undefined;
  stdout: string;
}

/** Runs git in `cwd` with `args`, writing `input` to its stdin. Never rejects. */
export type GitRunner = (cwd: string, args: readonly string[], input: string) => Promise<GitResult>;

/**
 * A name that stands for "a file directly in the opened folder". When git ignores it, the folder
 * itself lies in an ignored part of an enclosing repository (someone opened `artifacts/Old` on its
 * own) or the repository ignores everything by default; filtering would then hide the whole folder,
 * so nothing is filtered.
 */
const FOLDER_PROBE = ".csharp-solution-explorer-probe";

/** One call answers for every file; a git that takes longer than this is treated as unavailable. */
const GIT_TIMEOUT_MS = 15_000;

/**
 * The entries of `files` (absolute paths) that git does not ignore in the repository containing
 * `folder`. Returns `files` unchanged whenever git cannot answer: no git installed, `folder` not in a
 * repository, a timeout. Filtering is a convenience; it must never hide a solution because of an error.
 *
 * Tracked files are never reported as ignored (git's own rule), so a solution committed inside an
 * ignored folder stays visible. Files outside `folder` are kept as they are, and so is everything when
 * the opened folder is itself ignored (see `FOLDER_PROBE`).
 */
export async function filterGitIgnored(
  folder: string,
  files: readonly string[],
  run: GitRunner = runGit,
): Promise<string[]> {
  const inside = files.filter((file) => isInside(folder, file));
  if (inside.length === 0) {
    return [...files];
  }
  // `-z` on both sides: paths may contain spaces, quotes or newlines and come back exactly as sent.
  const relative = inside.map((file) => toGitPath(path.relative(folder, file)));
  const input = [FOLDER_PROBE, ...relative].join("\0") + "\0";
  const result = await run(folder, ["check-ignore", "--stdin", "-z"], input);
  if (result.code === 1) {
    return [...files]; // git answered: nothing is ignored
  }
  if (result.code !== 0) {
    return [...files]; // 128: not a repository; undefined: git missing or timed out
  }
  const ignored = new Set(result.stdout.split("\0").filter(Boolean).map(toGitPath));
  if (ignored.size === 0 || ignored.has(FOLDER_PROBE)) {
    return [...files];
  }
  return files.filter((file) => !isInside(folder, file) || !ignored.has(toGitPath(path.relative(folder, file))));
}

function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/** Git reports paths with forward slashes on every platform. */
function toGitPath(relative: string): string {
  return relative.split(path.sep).join("/");
}

/** Runs the real git; resolves with `code: undefined` when it cannot be started or runs too long. */
export const runGit: GitRunner = (cwd, args, input) =>
  new Promise<GitResult>((resolve) => {
    let stdout = "";
    let settled = false;
    const finish = (code: number | undefined): void => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout });
      }
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("git", [...args], { cwd, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      resolve({ code: undefined, stdout: "" });
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      finish(undefined);
    }, GIT_TIMEOUT_MS);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.on("error", () => finish(undefined));
    child.on("close", (code) => finish(code ?? undefined));
    // A git that exits before reading everything (not a repository) closes stdin early; ignore that.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
  });
