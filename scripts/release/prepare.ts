// Prepares a release as a branch with one commit, ready to be pushed and opened as a pull request:
//   npm run release:prepare                 version from the CHANGELOG (see bumpFor)
//   npm run release:prepare -- minor        force patch | minor | major
//   npm run release:prepare -- 1.0.0        an explicit version
//
// It sets the version in package.json and package-lock.json, turns `## [Unreleased]` into
// `## [x.y.z] - <today>` and commits that on `release/vx.y.z`. It pushes nothing: merging the pull
// request into main is what releases, through .github/workflows/release.yml (tag, GitHub release,
// VS Marketplace, Open VSX).
//
// Refuses unless on an up-to-date, clean `main` and the version is not tagged yet.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bumpFor, nextVersion, releaseChangelog, type Bump } from "./changelog.js";

const repoRoot = join(__dirname, "..", "..");
const run = (command: string, ...args: string[]): string =>
  execFileSync(command, args, { cwd: repoRoot, encoding: "utf8" }).trim();
const git = (...args: string[]): string => run("git", ...args);

function fail(message: string): never {
  process.stderr.write(`\n✗ ${message}\n\n`);
  process.exit(1);
}

function chooseVersion(current: string, changelog: string, arg: string | undefined): string {
  if (arg === undefined) {
    return nextVersion(current, bumpFor(changelog));
  }
  if (["major", "minor", "patch"].includes(arg)) {
    return nextVersion(current, arg as Bump);
  }
  if (/^\d+\.\d+\.\d+$/.test(arg)) {
    return arg;
  }
  return fail(`Unknown argument '${arg}': use patch, minor, major or a version like 1.2.3.`);
}

function main(): void {
  if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") {
    fail("Not on 'main'. A release is prepared from main.");
  }
  if (git("status", "--porcelain") !== "") {
    fail("The working tree is not clean. Commit or stash your changes first.");
  }
  git("fetch", "origin", "main", "--tags");
  if (git("rev-parse", "main") !== git("rev-parse", "origin/main")) {
    fail("Local 'main' differs from 'origin/main'. Pull first.");
  }

  const changelogPath = join(repoRoot, "CHANGELOG.md");
  const changelog = readFileSync(changelogPath, "utf8");
  const current = (JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { version: string }).version;
  let version: string;
  let updated: string;
  try {
    version = chooseVersion(current, changelog, process.argv[2]);
    updated = releaseChangelog(changelog, version, new Date().toISOString().slice(0, 10));
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  const tag = `v${version}`;
  if (git("tag", "--list", tag) !== "" || git("ls-remote", "--tags", "origin", tag) !== "") {
    fail(`${tag} is already tagged.`);
  }

  const branch = `release/${tag}`;
  if (git("branch", "--list", branch) !== "") {
    fail(`Branch '${branch}' already exists. Delete it or finish that release first.`);
  }
  git("switch", "-c", branch);
  writeFileSync(changelogPath, updated);
  // Sets package.json and package-lock.json the same way npm does it everywhere else.
  run("npm", "version", version, "--no-git-tag-version", "--allow-same-version");
  git("add", "CHANGELOG.md", "package.json", "package-lock.json");
  git("commit", "-q", "-m", `chore(release): ${tag}`);

  process.stdout.write(
    `\n✓ ${current} → ${version} prepared on '${branch}' (one commit).\n` +
      `  Next: push the branch and open a pull request into main. Merging it releases ${tag}:\n` +
      `  .github/workflows/release.yml tags it and publishes to GitHub, the VS Marketplace and Open VSX.\n\n`,
  );
}

main();
