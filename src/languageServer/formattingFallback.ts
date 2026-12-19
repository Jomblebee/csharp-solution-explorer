// The manifest names this extension as the default formatter for C# and Razor unconditionally, but
// the formatting providers only exist while the language server runs — and it deliberately stays off
// when the Microsoft C# extension is installed. Without a stand-in, every format request in that
// state fails with VS Code's "Extension … is configured as formatter but it cannot format
// 'csharp'-files", which names no cause and offers no way out. So we register a no-op formatter
// whenever the real one is absent, and explain the situation once per session.
//
// Pure on purpose (type-only import of ServerPhase): the registration itself lives in activate.ts.

import type { ServerPhase } from "./serverState.js";

/**
 * Whether the stand-in formatter should be registered. Exactly the inverse of "the real client owns
 * the providers" — the two must never be registered at once, because VS Code's default-formatter
 * lookup takes the first provider matching the extension id and would then pick by chance.
 */
export function shouldRegisterFallbackFormatter(phase: ServerPhase): boolean {
  return phase !== "running";
}

/**
 * Why formatting is unavailable, or `undefined` when the user should not be bothered. Transient
 * phases stay silent: a no-op save beats an error toast during the one-time ~60 MB download.
 */
export function fallbackMessage(phase: ServerPhase): string | undefined {
  switch (phase) {
    case "msExtConflict":
      return (
        "C# formatting is unavailable because the bundled language server stays off while the " +
        "Microsoft C# extension (ms-dotnettools.csharp) is installed. Disable that extension to " +
        "format with C# Solution Explorer, or set it as your formatter instead."
      );
    case "disabled":
      return (
        "C# formatting is unavailable because the bundled language server is switched off. Enable " +
        "it with the csharpSolutionExplorer.languageServer.enabled setting."
      );
    case "failed":
    case "stopped":
      return "C# formatting is unavailable because the bundled language server is not running.";
    default:
      return undefined;
  }
}
