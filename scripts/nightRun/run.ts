// Looks for tests that fail only now and then, as GitHub's nightly run finds them (npm run test:night):
// all integration tests on the oldest supported VS Code and on VSCodium, several times, and on macOS on
// the slow cores only, where what depends on speed shows up. Goes on after a failure and says at the end
// which test failed how often. See plan.ts for the options.
//
// The output of every round is in .vscode-test/night-run/, with report.txt after each round, so a run
// that is stopped early has its result too.

import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { duration } from "../prCheck/parts.js";
import { failedTests, parseArgs, report, rounds, USAGE, type Options, type Round, type RoundResult } from "./plan.js";

const root = path.resolve(__dirname, "..", "..");
const out = path.join(root, ".vscode-test", "night-run");
const node = (script: string, ...args: string[]): string[] => [process.execPath, "--import", "tsx", path.join(root, script), ...args];

/** Downloads the latest VSCodium unless it is there; returns its executable. */
function vscodium(): string {
  const [command, ...args] = node("scripts/vscodium/fetch.ts");
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (result.status !== 0) {
    throw new Error("VSCodium could not be downloaded.");
  }
  return result.stdout.trim();
}

/** The tests, on macOS kept awake and, unless `fast`, on the slow cores. */
function command(fast: boolean): string[] {
  const tests = node("test/integration/runIntegration.ts");
  return process.platform === "darwin" ? ["caffeinate", "-i", ...(fast ? [] : ["taskpolicy", "-b"]), ...tests] : tests;
}

async function runRound({ editor, round }: Round, options: Options, codium: string | undefined): Promise<RoundResult> {
  const began = Date.now();
  const log = path.join(out, `${editor}-${round}.log`);
  const env: NodeJS.ProcessEnv = { ...process.env, CSE_IT_GREP: options.grep ?? "" };
  delete env.CSE_VSCODE_PATH;
  delete env.CSE_VSCODE_VERSION;
  Object.assign(env, editor === "vscodium" ? { CSE_VSCODE_PATH: codium } : { CSE_VSCODE_VERSION: editor });
  const [program, ...args] = command(options.fast);
  const child = spawn(program, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  const output = createWriteStream(log);
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  await new Promise<void>((resolve) => output.end(resolve));
  return {
    editor,
    round,
    passed: code === 0,
    seconds: (Date.now() - began) / 1000,
    failedTests: failedTests(readFileSync(log, "utf8")),
    log: path.relative(root, log),
  };
}

async function main(args: string[]): Promise<number> {
  if (args.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseArgs(args);
  const plan = rounds(options);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const codium = options.editors.includes("vscodium") ? vscodium() : undefined;
  if (!options.fast && process.platform !== "darwin") {
    console.log("The tests run at full speed: slowing them down works on macOS only.");
  }
  const results: RoundResult[] = [];
  for (const next of plan) {
    const result = await runRound(next, options, codium);
    results.push(result);
    writeFileSync(path.join(out, "report.txt"), `${report(results, plan.length)}\n`);
    const failed = result.passed ? "passed" : `failed: ${result.failedTests.join("; ") || result.log}`;
    console.log(`${results.length}/${plan.length} ${next.editor}, round ${next.round} (${duration(result.seconds)}): ${failed}`);
  }
  console.log(`\n${report(results, plan.length)}`);
  return results.every((result) => result.passed) ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
