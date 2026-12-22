// What a VSCodium release looks like (https://github.com/VSCodium/vscodium/releases): the asset
// names, their .sha256 files, where the executable sits in the unpacked archive and how to unpack
// it. fetch.ts does the downloading. Pure: no IO.

import * as path from "node:path";

export interface Target {
  platform: NodeJS.Platform;
  arch: string;
}

/** `version` if it looks like a VSCodium release, e.g. "1.2.34567"; it ends up in URLs and paths. */
export function checkedVersion(version: unknown): string {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Not a VSCodium version: ${JSON.stringify(version)}`);
  }
  return version;
}

/** The release asset for one system: a zip for macOS and Windows, a tar.gz for Linux. */
export function assetName(version: string, { platform, arch }: Target): string {
  if (!["linux", "darwin", "win32"].includes(platform) || !["x64", "arm64"].includes(arch)) {
    throw new Error(`No VSCodium build for ${platform}-${arch}`);
  }
  return `VSCodium-${platform}-${arch}-${version}.${platform === "linux" ? "tar.gz" : "zip"}`;
}

export function downloadUrl(version: string, asset: string): string {
  return `https://github.com/VSCodium/vscodium/releases/download/${version}/${asset}`;
}

/** The hash for `asset` in the text of its .sha256 file (`<hash>  <name>`). */
export function parseChecksum(text: string, asset: string): string {
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-f]{64}) [ *](.+)$/i.exec(line.trimEnd());
    if (match && match[2] === asset) {
      return match[1].toLowerCase();
    }
  }
  throw new Error(`No SHA-256 for ${asset} in ${JSON.stringify(text.slice(0, 200))}`);
}

/** The application binary below the unpacked archive; the `bin/codium` scripts are the CLI. */
export function executablePath(dir: string, platform: NodeJS.Platform): string {
  switch (platform) {
    case "darwin":
      return path.join(dir, "VSCodium.app", "Contents", "MacOS", "VSCodium");
    case "win32":
      return path.join(dir, "VSCodium.exe");
    default:
      return path.join(dir, "codium");
  }
}

/** Whether an executable (as given in CSE_VSCODE_PATH) is VSCodium rather than VS Code. */
export function isVsCodium(executable: string | undefined): boolean {
  // win32.basename splits at both kinds of slash.
  return /^(vs)?codium(\.exe)?$/i.test(path.win32.basename(executable ?? ""));
}

/**
 * The command that unpacks `archive` into the existing folder `dir`. macOS: ditto keeps the app's
 * symlinks and signature. Windows: the system's bsdtar reads zip; a GNU tar found first on PATH
 * (Git's) would not.
 */
export function unpackCommand(archive: string, dir: string, platform: NodeJS.Platform, systemRoot = "C:\\Windows"): [string, string[]] {
  switch (platform) {
    case "darwin":
      return ["ditto", ["-x", "-k", archive, dir]];
    case "win32":
      return [path.win32.join(systemRoot, "System32", "tar.exe"), ["-xf", archive, "-C", dir]];
    default:
      return ["tar", ["-xzf", archive, "-C", dir]];
  }
}
