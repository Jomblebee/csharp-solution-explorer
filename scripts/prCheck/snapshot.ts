// Copies the working tree without what git ignores (node_modules, build output, other worktrees):
// what a checkout on GitHub would hold if everything were committed.

import { execFileSync, spawn } from "node:child_process";
import { lstatSync, mkdirSync } from "node:fs";
import * as path from "node:path";
import type { Writable } from "node:stream";

export const root = path.resolve(__dirname, "..", "..");

export function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
}

/** Tracked and new files, relative to the root, without those deleted in the working tree. */
function files(): string[] {
  const listed = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0");
  return [...new Set(listed)].filter((file) => file && lstatSync(path.join(root, file), { throwIfNoEntry: false })?.isDirectory() === false);
}

/** Resolves once the process has ended well. */
export function finished(name: string, child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${name} ended with exit code ${code}`))));
  });
}

/** Writes the working tree as a tar stream and ends the stream. */
export async function streamTree(target: Writable): Promise<void> {
  // Without these macOS adds its extended attributes, which Linux unpacks as extra files.
  const mac = process.platform === "darwin" ? ["--no-mac-metadata", "--no-xattrs"] : [];
  const tar = spawn("tar", [...mac, "--null", "-cf", "-", "-T", "-"], { cwd: root, stdio: ["pipe", "pipe", "inherit"] });
  tar.stdout.pipe(target);
  tar.stdin.end(files().join("\0"));
  await finished("tar", tar);
}

/** A tar that unpacks its stdin into `dir`. */
function untar(dir: string): ReturnType<typeof spawn> & { stdin: Writable } {
  mkdirSync(dir, { recursive: true });
  return spawn("tar", ["-xf", "-", "-C", dir], { stdio: ["pipe", "inherit", "inherit"] });
}

export async function copyTree(dir: string): Promise<void> {
  const tar = untar(dir);
  await Promise.all([finished("tar", tar), streamTree(tar.stdin)]);
}

/** The files of a commit. */
export async function copyCommit(commit: string, dir: string): Promise<void> {
  const tar = untar(dir);
  const archive = spawn("git", ["archive", "--format=tar", commit], { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
  archive.stdout.pipe(tar.stdin);
  await Promise.all([finished("git archive", archive), finished("tar", tar)]);
}
