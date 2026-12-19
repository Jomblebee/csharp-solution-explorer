// Decides when a build problem is already reported by the language server, so the Problems panel
// lists it once — Visual Studio's "Build + IntelliSense" view. Free of `vscode` imports so the rule
// is unit-testable; the host maps both kinds of diagnostics onto `ProblemKey`.

/** The parts of a diagnostic that identify a problem: 0-based start line, code and message. */
export interface ProblemKey {
  line: number;
  /** e.g. `CS1002`; empty when the diagnostic has none. */
  code: string;
  message: string;
}

/**
 * Whether `build` is the same problem as one of `live`: same start line and same code. Positions
 * within the line and the message wording may differ between the compiler run of a build and the
 * language server (localization, columns of a range), so they are not compared — except that a
 * problem without a code falls back to its message.
 */
export function isReportedLive(build: ProblemKey, live: readonly ProblemKey[]): boolean {
  return live.some((other) => {
    if (other.line !== build.line) {
      return false;
    }
    if (build.code) {
      return other.code.toLowerCase() === build.code.toLowerCase();
    }
    return !other.code && other.message.trim() === build.message.trim();
  });
}

/** Normalizes a `vscode.Diagnostic.code` (string, number or `{ value, target }`) to a string. */
export function codeText(code: string | number | { value: string | number } | undefined): string {
  if (code === undefined) {
    return "";
  }
  return typeof code === "object" ? String(code.value) : String(code);
}
