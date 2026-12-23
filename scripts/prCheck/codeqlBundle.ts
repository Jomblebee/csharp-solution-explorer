// The CodeQL bundle (command line tool and queries) that `npm run pr:check` downloads: version,
// release asset, where it is cached. Pure: no IO; codeql.ts does the downloading.
//
// The queries are open source (github/codeql, MIT), the tool is not. Its terms allow analysing a
// codebase under an OSI-approved licence, which this repository is, so it stays an optional tool of
// the developer: downloaded from GitHub on request, never a dependency, a copy or part of the .vsix.

import * as path from "node:path";

/** Of github/codeql-action; GitHub's default setup uses the newest one within days. */
export const CODEQL_VERSION = "2.27.7";

export const CODEQL_TERMS = "https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md";

export interface Host {
  platform: NodeJS.Platform;
  arch: string;
}

/** Asset name and download size in MB (of 2.27, for the question before the download). */
export function bundleAsset({ platform, arch }: Host): { name: string; megabytes: number } {
  // macOS has one build; on arm64 parts of it need Rosetta 2.
  const assets: Record<string, [string, number]> = {
    "darwin-arm64": ["osx64", 880],
    "darwin-x64": ["osx64", 880],
    "linux-x64": ["linux64", 560],
    "linux-arm64": ["linux-arm64", 550],
    "win32-x64": ["win64", 570],
  };
  const asset = assets[`${platform}-${arch}`];
  if (!asset) {
    throw new Error(`There is no CodeQL bundle for ${platform}-${arch}`);
  }
  return { name: `codeql-bundle-${asset[0]}.tar.zst`, megabytes: asset[1] };
}

export function bundleUrl(asset: string, version = CODEQL_VERSION): string {
  return `https://github.com/github/codeql-action/releases/download/codeql-bundle-v${version}/${asset}`;
}

/** The version in a release tag of github/codeql-action, for the nightly dependency updates. */
export function versionOfTag(tag: unknown): string {
  const match = /^codeql-bundle-v(\d+\.\d+\.\d+)$/.exec(String(tag));
  if (!match) {
    throw new Error(`Not a CodeQL bundle release: ${JSON.stringify(tag)}`);
  }
  return match[1];
}

/**
 * The user's cache folder for this repository's tools. Outside of the checkout, so that several
 * worktrees share one bundle and no tool scans it.
 */
export function toolCache(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  const base =
    platform === "darwin"
      ? path.join(home, "Library", "Caches")
      : platform === "win32"
        ? env.LOCALAPPDATA || path.join(home, "AppData", "Local")
        : env.XDG_CACHE_HOME || path.join(home, ".cache");
  return path.join(base, "csharp-solution-explorer");
}
