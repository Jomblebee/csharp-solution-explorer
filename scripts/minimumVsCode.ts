// The oldest VS Code this extension supports has exactly one home: `engines.vscode` in package.json.
// Everything else derives it from there (the nightly integration run via CSE_VSCODE_VERSION=minimum)
// or is checked against it by test/scripts/minimumVsCode.test.ts (@types/vscode, the README), so
// raising it means changing package.json and whatever that test then names. Pure: no IO.

/** The minimum version in `engines.vscode`, e.g. "1.98.0" for "^1.98.0". */
export function minimumVsCode(packageJson: string): string {
  const range = (JSON.parse(packageJson) as { engines?: { vscode?: unknown } }).engines?.vscode;
  const match = typeof range === "string" ? /^\^(\d+\.\d+\.\d+)$/.exec(range) : null;
  if (!match) {
    throw new Error(`engines.vscode must look like "^1.2.3", got ${JSON.stringify(range)}`);
  }
  return match[1];
}
