import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { filterGitIgnored, runGit, type GitRunner } from "../../src/solutionExplorer/gitIgnoreFilter.js";

const root = path.join(path.sep, "repo");
const at = (...parts: string[]): string => path.join(root, ...parts);

/** A fake git that reports `ignored` (git-style relative paths) and records what it was asked. */
function fakeGit(code: number | undefined, ignored: string[] = []): GitRunner & { calls: string[][] } {
  const calls: string[][] = [];
  const run = (async (_cwd: string, _args: readonly string[], input: string) => {
    // The first entry is the folder probe; record only the files.
    calls.push(input.split("\0").filter(Boolean).slice(1));
    return { code, stdout: ignored.map((p) => p + "\0").join("") };
  }) as GitRunner & { calls: string[][] };
  run.calls = calls;
  return run;
}

describe("filterGitIgnored", () => {
  it("drops what git reports as ignored and keeps the rest in order", async () => {
    const files = [at("App.slnx"), at(".claude", "worktrees", "x", "App.slnx"), at("artifacts", "Old", "Old.sln")];
    const git = fakeGit(0, [".claude/worktrees/x/App.slnx", "artifacts/Old/Old.sln"]);
    assert.deepEqual(await filterGitIgnored(root, files, git), [at("App.slnx")]);
    assert.deepEqual(git.calls, [["App.slnx", ".claude/worktrees/x/App.slnx", "artifacts/Old/Old.sln"]]);
  });

  it("keeps everything when git says nothing is ignored (exit 1)", async () => {
    const files = [at("App.slnx"), at("src", "A", "A.csproj")];
    assert.deepEqual(await filterGitIgnored(root, files, fakeGit(1)), files);
  });

  it("keeps everything when git cannot answer: not a repository, missing, timed out", async () => {
    const files = [at("App.slnx"), at("artifacts", "Old.sln")];
    for (const code of [128, undefined]) {
      assert.deepEqual(await filterGitIgnored(root, files, fakeGit(code, ["artifacts/Old.sln"])), files);
    }
  });

  it("filters nothing when git ignores the opened folder itself", async () => {
    const files = [at("App.slnx"), at("Old", "Old.sln")];
    const git = fakeGit(0, [".csharp-solution-explorer-probe", "App.slnx", "Old/Old.sln"]);
    assert.deepEqual(await filterGitIgnored(root, files, git), files);
  });

  it("does not call git for files outside the folder and keeps them", async () => {
    const outside = path.join(path.sep, "elsewhere", "Lib.csproj");
    const git = fakeGit(0, []);
    assert.deepEqual(await filterGitIgnored(root, [outside], git), [outside]);
    assert.equal(git.calls.length, 0);
  });

  it("does not call git for an empty list", async () => {
    const git = fakeGit(0);
    assert.deepEqual(await filterGitIgnored(root, [], git), []);
    assert.equal(git.calls.length, 0);
  });
});

describe("filterGitIgnored with the real git", () => {
  let repo = "";
  let plain = "";
  const write = (rel: string): string => {
    const file = path.join(repo, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "");
    return file;
  };
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  };

  before(() => {
    repo = mkdtempSync(path.join(tmpdir(), "cse-gitignore-"));
    plain = mkdtempSync(path.join(tmpdir(), "cse-nogit-"));
    git("init", "-q");
    writeFileSync(path.join(repo, ".gitignore"), "artifacts/\n*.bak.sln\n!keep.bak.sln\n");
    writeFileSync(path.join(repo, ".git", "info", "exclude"), "**/.claude/worktrees/\n");
  });
  after(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(plain, { recursive: true, force: true });
  });

  it("applies .gitignore, negations and .git/info/exclude, paths with spaces included", async () => {
    const kept = [write("App.slnx"), write("src/My App/My App.csproj"), write("keep.bak.sln")];
    const dropped = [
      write(".claude/worktrees/feature x/App.slnx"),
      write("artifacts/Kunde (Kopie)/Old.sln"),
      write("old.bak.sln"),
    ];
    assert.deepEqual(await filterGitIgnored(repo, [...kept, ...dropped], runGit), kept);
  });

  it("never hides a file git tracks, even inside an ignored folder", async () => {
    const tracked = write("artifacts/Tracked/Tracked.sln");
    git("add", "-f", "artifacts/Tracked/Tracked.sln");
    assert.deepEqual(await filterGitIgnored(repo, [tracked], runGit), [tracked]);
  });

  it("filters nothing in a folder opened from inside an ignored folder of the repository", async () => {
    const folder = path.join(repo, "artifacts", "Opened");
    const file = write("artifacts/Opened/Opened.sln");
    const nested = write("artifacts/Opened/Backup/Opened.sln");
    assert.deepEqual(await filterGitIgnored(folder, [file, nested], runGit), [file, nested]);
  });

  it("filters nothing outside a repository", async () => {
    const file = path.join(plain, "artifacts", "Old.sln");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "");
    writeFileSync(path.join(plain, ".gitignore"), "artifacts/\n");
    // GIT_CEILING_DIRECTORIES keeps git from finding a repository above the temp folder.
    const previous = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = path.dirname(plain);
    try {
      assert.deepEqual(await filterGitIgnored(plain, [file], runGit), [file]);
    } finally {
      if (previous === undefined) {
        delete process.env.GIT_CEILING_DIRECTORIES;
      } else {
        process.env.GIT_CEILING_DIRECTORIES = previous;
      }
    }
  });
});
