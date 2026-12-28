// The command line of "Run with Hot Reload", and what its answers mean. Pure.

import { runArguments, type RunOptions } from "../solutionExplorer/commands/runArguments.js";

/** `--non-interactive`: a change that cannot be applied restarts the program without asking. */
export function watchArguments(project: string, options: RunOptions): string[] {
  return ["watch", "--non-interactive", "--project", project, "run", ...runArguments(options)];
}

/**
 * `refreshPort`: where the page in the browser hears from `dotnet watch`; the SDK would take a random one.
 * `noBrowser`: a program that does nothing. The extension opens the browser itself, the one chosen for F5.
 * DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER is not enough: with it, open pages are not reloaded after a restart.
 */
export function watchEnvironment(refreshPort: number, noBrowser: string): Record<string, string> {
  return {
    DOTNET_WATCH_BROWSER_PATH: noBrowser,
    DOTNET_WATCH_AUTO_RELOAD_WS_PORT: String(refreshPort),
  };
}

/** `--non-interactive` came with this SDK. */
const OLDEST_SDK = 7;

/** Why `dotnet watch` cannot be used, from what `dotnet watch --version` printed; undefined when it can. */
export function watchProblem(answer: { ok: boolean; output: string }): string | undefined {
  const lines = answer.output.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!answer.ok) {
    // For a global.json that asks for a missing SDK, the useful line comes last.
    const reason = lines.find((line) => line.startsWith("Install the ")) ?? lines[0] ?? "it could not be started.";
    return `Hot Reload needs 'dotnet watch', which does not work here: ${reason}`;
  }
  const major = /^(\d+)\./.exec(lines[0] ?? "")?.[1];
  return major !== undefined && Number(major) < OLDEST_SDK
    ? `Hot Reload needs the .NET ${OLDEST_SDK} SDK or later; this project uses ${lines[0].split(/[-+]/)[0]}.`
    : undefined;
}

/** `outputType` as MSBuild reports it. */
export function isRunnable(outputType: string): boolean {
  return /^(win)?exe$/i.test(outputType);
}

/**
 * Whether a page on the user's computer reaches `dotnet watch` in a remote window. The page is told the
 * port's number there, so the forwarded one must be the same.
 */
export function refreshReachable(external: { scheme: string; authority: string }, port: number): boolean {
  return external.scheme === "http" && [`localhost:${port}`, `127.0.0.1:${port}`].includes(external.authority);
}
