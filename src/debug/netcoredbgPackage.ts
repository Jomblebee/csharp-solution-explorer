// URLs and archive layout for netcoredbg, the OSS debug adapter (Samsung, MIT). It speaks the
// Debug Adapter Protocol natively (`--interpreter=vscode`), so we only download and launch it —
// no protocol implementation of our own. Pure: no `vscode`, no IO, so it stays unit-testable.

import { Rid } from "../languageServer/rid.js";

/**
 * Pinned release tag. Never resolve "latest": a new upstream release must not be able to change
 * what users get without a deliberate bump (same reasoning as `ROSLYN_LS_VERSION`). The nightly
 * dependency-updates workflow proposes a new release as a pull request, whose integration tests
 * download and run it on all three systems. Before merging one, see the spike notes and re-check
 * `assetName`, since the macOS asset switched from `.tar.gz` to `.zip` between 3.1.3 and 3.2.0.
 */
export const NETCOREDBG_VERSION = "3.2.0-1092";

/**
 * Used instead of `NETCOREDBG_VERSION` on Linux systems too old to start it, such as Debian 12 and
 * Ubuntu 22.04 (https://github.com/Samsung/netcoredbg/issues/263). Deliberately not a pin the
 * nightly workflow updates.
 */
export const NETCOREDBG_OLDER_GLIBC_VERSION = "3.1.3-1062";

// The oldest glibc each of the two starts with: the highest `GLIBC_x.y` in `objdump -T netcoredbg`
// of the Linux assets, the same on x64 and arm64. Check the first again when the pin changes.
export const NETCOREDBG_MIN_GLIBC = "2.38";
export const NETCOREDBG_OLDER_MIN_GLIBC = "2.34";

/** Whether glibc version `a` is older than `b`; they are pairs of numbers, so 2.4 is older than 2.34. */
function isOlderGlibc(a: string, b: string): boolean {
  const [aMajor, aMinor = 0] = a.split(".").map(Number);
  const [bMajor, bMinor = 0] = b.split(".").map(Number);
  return aMajor < bMajor || (aMajor === bMajor && aMinor < bMinor);
}

/**
 * The glibc version from Node's diagnostic report (`process.report.getReport()`), or `undefined`
 * where it names none: not Linux, a musl-based Linux, or no usable report.
 */
export function glibcFromReport(report: unknown): string | undefined {
  const version = (report as { header?: { glibcVersionRuntime?: unknown } } | undefined)?.header?.glibcVersionRuntime;
  return typeof version === "string" && /^\d+\.\d+/.test(version) ? version : undefined;
}

/**
 * The release to download for `rid` on a system with this glibc. An unknown glibc gets the pinned
 * one: if that cannot start, `startFailureMessage` says so. Throws where neither release can.
 */
export function debuggerVersionFor(rid: DebugRid, glibc: string | undefined): string {
  if (!rid.startsWith("linux-") || glibc === undefined || !isOlderGlibc(glibc, NETCOREDBG_MIN_GLIBC)) {
    return NETCOREDBG_VERSION;
  }
  if (isOlderGlibc(glibc, NETCOREDBG_OLDER_MIN_GLIBC)) {
    throw new Error(
      `The .NET debugger needs glibc ${NETCOREDBG_OLDER_MIN_GLIBC} or newer, and this system has ${glibc}. ` +
        "Build netcoredbg on this system (github.com/Samsung/netcoredbg) and set " +
        "'csharpSolutionExplorer.debug.debuggerPath'.",
    );
  }
  return NETCOREDBG_OLDER_GLIBC_VERSION;
}

/**
 * What to tell the user when the adapter ended before it answered anything. `reason` is its stderr
 * or the spawn error.
 */
export function startFailureMessage(reason: string, platform: NodeJS.Platform): string {
  const line = reason.split("\n").find((l) => l.trim() !== "")?.trim();
  const linux =
    platform === "linux"
      ? " Its published builds need a recent glibc and libstdc++; musl-based distributions such as Alpine are not supported."
      : "";
  return (
    `The .NET debugger could not start${line ? `: ${line.replace(/\.$/, "")}` : ""}.${linux} ` +
    "You can build netcoredbg on this system and set 'csharpSolutionExplorer.debug.debuggerPath'. " +
    "See the 'C# Debugger' output for details."
  );
}

/**
 * The platforms Samsung publishes a build for. Deliberately narrower than the language server's
 * `Rid`: there is no `osx-x64` (Intel Mac), no `win-arm64` and no musl build, so encoding the gap
 * in the type makes the compiler catch a missing case instead of producing a 404 at runtime.
 */
export type DebugRid = "win-x64" | "linux-x64" | "linux-arm64" | "osx-arm64";

/** Narrows a detected RID; `undefined` means no published build exists for this platform. */
export function toDebugRid(rid: Rid | undefined): DebugRid | undefined {
  switch (rid) {
    case "win-x64":
    case "linux-x64":
    case "linux-arm64":
    case "osx-arm64":
      return rid;
    default:
      // osx-x64, win-arm64, or an unsupported platform entirely.
      return undefined;
  }
}

/**
 * Asset file name in the GitHub release. Note the upstream naming does not follow .NET RIDs:
 * x64 Linux is `amd64` and Windows is just `win64`.
 */
export function assetName(rid: DebugRid): string {
  switch (rid) {
    case "win-x64":
      return "netcoredbg-win64.zip";
    case "linux-x64":
      return "netcoredbg-linux-amd64.tar.gz";
    case "linux-arm64":
      return "netcoredbg-linux-arm64.tar.gz";
    case "osx-arm64":
      return "netcoredbg-osx-arm64.zip";
  }
}

/** macOS and Windows ship ZIPs (yauzl handles those); only Linux needs tar.gz. */
export function archiveKind(rid: DebugRid): "zip" | "tar.gz" {
  return assetName(rid).endsWith(".zip") ? "zip" : "tar.gz";
}

export function releaseAssetUrl(rid: DebugRid, version: string): string {
  return `https://github.com/Samsung/netcoredbg/releases/download/${version}/${assetName(rid)}`;
}

/**
 * Every archive nests its contents in a single `netcoredbg/` directory. The whole directory must be
 * extracted, not just the executable: `libdbgshim.dylib`/`.so` and the managed `ManagedPart.dll`
 * sit next to it and are required at runtime.
 */
export const ARCHIVE_PREFIX = "netcoredbg/";

/** Path of the adapter executable relative to the extracted directory. */
export function binaryRelPath(rid: DebugRid): string {
  return rid.startsWith("win-") ? "netcoredbg.exe" : "netcoredbg";
}

/**
 * Builds the adapter command line. netcoredbg speaks DAP over stdio with `--interpreter=vscode`;
 * `--log=file` writes a trace next to the binary and is only enabled by the logging setting.
 */
export function buildAdapterExecutable(binaryPath: string, logging = false): { command: string; args: string[] } {
  const args = ["--interpreter=vscode"];
  if (logging) {
    args.push("--log=file");
  }
  return { command: binaryPath, args };
}
