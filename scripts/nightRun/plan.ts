// The command line and the report of `npm run test:night`. Pure: no IO, unit-tested; run.ts does the work.

import { duration } from "../prCheck/parts.js";

/** What GitHub's nightly run tests, except "insiders", which changes daily and is a new download each time. */
export const DEFAULT_EDITORS: readonly string[] = ["minimum", "vscodium"];
export const DEFAULT_ROUNDS = 3;

export interface Options {
  /** "vscodium" or a value for CSE_VSCODE_VERSION. */
  editors: string[];
  rounds: number;
  /** Only the tests whose name contains this text. */
  grep?: string;
  /** Do not slow the tests down. */
  fast: boolean;
}

export const USAGE = `npm run test:night                      ${DEFAULT_EDITORS.join(" and ")}, ${DEFAULT_ROUNDS} rounds, slowed down
npm run test:night -- <editor> ...     these: minimum, stable, insiders, vscodium or a version such as 1.100.0
  --rounds <number>   how often each editor runs all tests (default ${DEFAULT_ROUNDS})
  --grep <text>       only the tests whose name contains the text
  --fast              at full speed`;

export function parseArgs(args: readonly string[]): Options {
  const options: Options = { editors: [], rounds: DEFAULT_ROUNDS, fast: false };
  const rest = [...args];
  const value = (flag: string): string => {
    const next = rest.shift();
    if (!next || next.startsWith("--")) {
      throw new Error(`${flag} needs a value\n\n${USAGE}`);
    }
    return next;
  };
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
    if (arg === "--rounds") {
      options.rounds = Number(value(arg));
      if (!Number.isInteger(options.rounds) || options.rounds < 1) {
        throw new Error(`--rounds needs a whole number above 0\n\n${USAGE}`);
      }
    } else if (arg === "--grep") {
      options.grep = value(arg);
    } else if (arg === "--fast") {
      options.fast = true;
    } else if (/^(minimum|stable|insiders|vscodium|\d+\.\d+\.\d+)$/.test(arg)) {
      options.editors.push(arg);
    } else {
      throw new Error(`Unknown argument "${arg}"\n\n${USAGE}`);
    }
  }
  options.editors = options.editors.length > 0 ? [...new Set(options.editors)] : [...DEFAULT_EDITORS];
  return options;
}

export interface Round {
  editor: string;
  round: number;
}

/** Every editor once, then all again: a run that is stopped early has still seen each of them. */
export function rounds(options: Options): Round[] {
  return Array.from({ length: options.rounds }, (_, i) => options.editors.map((editor) => ({ editor, round: i + 1 }))).flat();
}

export interface RoundResult extends Round {
  passed: boolean;
  seconds: number;
  failedTests: string[];
  /** Where the output is. */
  log: string;
}

/** The names of the failed tests in the output of the integration tests. */
export function failedTests(log: string): string[] {
  return [...new Set([...log.matchAll(/^\s*✘ (.+?)(?: \(\d+ ms\))?\r?$/gm)].map((match) => match[1]))];
}

/** What failed how often, most often first, and where to read on. */
export function report(results: readonly RoundResult[], planned: number): string {
  const rows = results.map((r) => `${r.passed ? "✔" : "✘"} ${r.editor}, round ${r.round}  ${duration(r.seconds)}`);
  const failures = new Map<string, RoundResult[]>();
  for (const result of results.filter((r) => !r.passed)) {
    const names = result.failedTests.length > 0 ? result.failedTests : ["(no test failed; the run itself did)"];
    names.forEach((name) => failures.set(name, [...(failures.get(name) ?? []), result]));
  }
  const details = [...failures]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([name, seen]) =>
      [`${name}: failed in ${seen.length} of ${results.length}`, ...seen.map((r) => `  ${r.editor}, round ${r.round}: ${r.log}`)].join("\n"),
    );
  const missing = planned > results.length ? ` (${results.length} of ${planned} rounds so far)` : "";
  const verdict = failures.size === 0 ? "No test failed" : `Failed tests: ${failures.size}`;
  return [rows.join("\n"), ...details, `${verdict}${missing}.`].filter(Boolean).join("\n\n");
}
