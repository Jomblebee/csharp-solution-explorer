// Times the Error List's webview with as many entries as a large repository produces: opens
// harness.html in a headless Chrome, runs the steps in harness.js several times per entry count and
// prints the median of each step. A run can be saved and a later one compared with it, so a change
// shows its effect step by step.
//
//   npm run bench:error-list                                # 1000, 20000 and 50000 entries, 5 runs each
//   npm run bench:error-list -- 5000 100000 --runs 3        # other counts and runs
//   npm run bench:error-list -- --save before               # keeps the result in .bench/error-list-before.json
//   npm run bench:error-list -- --compare before            # measures again and compares with it
//
// Needs Google Chrome or Chromium; CHROME_PATH names another. Not part of CI: the numbers depend on
// the machine, so compare runs on the same one (test/errorList/errorListPerformance.test.ts is the
// check CI runs).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import * as path from "node:path";
import { HarnessRun, medianRun, openHarness } from "./chromeHarness.js";

const root = path.resolve(__dirname, "..", "..");
const resultsDir = path.join(root, ".bench");
const DEFAULT_COUNTS = [1000, 20000, 50000];
const DEFAULT_RUNS = 5;
/** A step slower than this feels sluggish; slower than SLOW_MS it feels stuck. */
const OK_MS = 100;
const SLOW_MS = 1000;

interface Saved {
  label: string;
  date: string;
  commit: string;
  machine: string;
  runsPerCount: number;
  runs: HarnessRun[];
}

interface Options {
  counts: number[];
  runs: number;
  save?: string;
  compare?: string;
}

function parseOptions(args: string[]): Options {
  const options: Options = { counts: [], runs: DEFAULT_RUNS };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--runs") {
      options.runs = Math.max(1, Number(args[++i]) || DEFAULT_RUNS);
    } else if (arg === "--save") {
      options.save = args[++i];
    } else if (arg === "--compare") {
      options.compare = args[++i];
    } else if (Number(arg) > 0) {
      options.counts.push(Number(arg));
    } else {
      throw new Error(`Unknown argument: ${arg}\nUsage: [counts…] [--runs N] [--save name] [--compare name]`);
    }
  }
  return options;
}

const resultFile = (label: string): string => path.join(resultsDir, `error-list-${label}.json`);

function load(label: string): Saved {
  const file = resultFile(label);
  if (!existsSync(file)) {
    throw new Error(`No saved run "${label}" (${path.relative(root, file)}); make one with --save ${label}.`);
  }
  return JSON.parse(readFileSync(file, "utf8")) as Saved;
}

function commit(): string {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim() !== "";
    return dirty ? `${sha} + uncommitted changes` : sha;
  } catch {
    return "unknown";
  }
}

const formatMs = (ms: number): string => (ms >= 100 ? `${Math.round(ms)} ms` : `${ms.toFixed(1)} ms`);

function mark(ms: number): string {
  return ms >= SLOW_MS ? "!!" : ms >= OK_MS ? "! " : "  ";
}

function printRuns(runs: HarnessRun[]): void {
  const steps = runs[0].results.map((result) => result.step);
  const width = Math.max(...steps.map((step) => step.length), 24);
  console.log(`${"entries".padEnd(width)}${runs.map((run) => String(run.n).padStart(14)).join("")}`);
  for (const step of steps) {
    const cells = runs.map((run) => {
      const ms = run.results.find((result) => result.step === step)?.ms ?? NaN;
      return `${formatMs(ms).padStart(11)} ${mark(ms)}`;
    });
    console.log(`${step.padEnd(width)}${cells.join("")}`);
  }
  console.log(`${"table rows in the page".padEnd(width)}${runs.map((run) => String(Math.max(...run.results.map((r) => r.rowsInDom))).padStart(14)).join("")}`);
  console.log(`${"DOM elements at the end".padEnd(width)}${runs.map((run) => String(run.domNodes).padStart(14)).join("")}`);
  console.log(`\n!  ${OK_MS} ms or more (noticeable)   !!  ${SLOW_MS} ms or more (feels stuck)`);
}

function printComparison(before: Saved, after: HarnessRun[]): void {
  console.log(`before: "${before.label}", ${before.date}, ${before.commit}`);
  console.log(`after:  now, ${commit()}`);
  if (before.machine !== cpus()[0]?.model) {
    console.log(`note: "${before.label}" was measured on another machine (${before.machine}); the numbers do not compare well.`);
  }
  for (const run of after) {
    const old = before.runs.find((candidate) => candidate.n === run.n);
    console.log(`\n${run.n} entries`);
    if (!old) {
      console.log(`  "${before.label}" has no run with ${run.n} entries.`);
      continue;
    }
    const width = Math.max(...run.results.map((result) => result.step.length), 24);
    console.log(`${"".padEnd(width)}${"before".padStart(12)}${"after".padStart(12)}${"change".padStart(17)}`);
    for (const result of run.results) {
      const previous = old.results.find((candidate) => candidate.step === result.step);
      if (!previous) {
        continue;
      }
      const change =
        previous.ms === 0 || result.ms === 0
          ? ""
          : result.ms <= previous.ms
            ? `${(previous.ms / result.ms).toFixed(1)}× faster`
            : `${(result.ms / previous.ms).toFixed(1)}× slower`;
      console.log(`${result.step.padEnd(width)}${formatMs(previous.ms).padStart(12)}${formatMs(result.ms).padStart(12)}${change.padStart(17)}`);
    }
    const rows = (r: HarnessRun): number => Math.max(...r.results.map((result) => result.rowsInDom));
    console.log(`${"table rows in the page".padEnd(width)}${String(rows(old)).padStart(12)}${String(rows(run)).padStart(12)}`);
  }
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const before = options.compare ? load(options.compare) : undefined;
  const counts = options.counts.length > 0 ? options.counts : (before?.runs.map((run) => run.n) ?? DEFAULT_COUNTS);
  const browser = await openHarness();
  const medians: HarnessRun[] = [];
  try {
    for (const n of counts) {
      const runs: HarnessRun[] = [];
      for (let i = 1; i <= options.runs; i++) {
        process.stdout.write(`\r${n} entries: run ${i} of ${options.runs} `);
        runs.push(await browser.run(n));
      }
      medians.push(medianRun(runs));
    }
  } finally {
    await browser.close();
  }
  process.stdout.write(`\r${" ".repeat(40)}\r`);
  console.log(`Median of ${options.runs} runs per count.\n`);
  if (before) {
    printComparison(before, medians);
  } else {
    printRuns(medians);
  }
  if (options.save) {
    mkdirSync(resultsDir, { recursive: true });
    const saved: Saved = {
      label: options.save,
      date: new Date().toISOString(),
      commit: commit(),
      machine: cpus()[0]?.model ?? "unknown",
      runsPerCount: options.runs,
      runs: medians,
    };
    writeFileSync(resultFile(options.save), `${JSON.stringify(saved, null, 2)}\n`);
    console.log(`\nSaved as "${options.save}" (${path.relative(root, resultFile(options.save))}); compare with --compare ${options.save}.`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
