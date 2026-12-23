// Runs before a pull request what GitHub checks on it (npm run pr:check): the quick checks side by
// side, then one after the other CodeQL, the integration and UI tests on this system and all tests
// again in a Linux container. See parts.ts for the options and CONTRIBUTING.md for the background.
//
// Exit code: 0 all passed, 1 something failed, 2 nothing failed but a part could not run here.
// The full output of every part is in .vscode-test/pr-check/<part>.log.

import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, rmSync } from "node:fs";
import * as path from "node:path";
import { createInterface } from "node:readline/promises";
import { installCodeql, missingCodeql, runCodeql } from "./codeql.js";
import { buildImage, linuxReports, lowDockerDisk, missingImage, noDocker, runLinux } from "./linux.js";
import {
  duration, exitCode, failureLines, linuxStepLog, parseArgs, summary, USAGE, type LinuxPart, type Options, type Part, type Result,
} from "./parts.js";
import { root } from "./snapshot.js";

const logs = path.join(root, ".vscode-test", "pr-check");
const logOf = (name: string): string => path.join(logs, `${name}.log`);
const isLinuxPart = (part: Part): part is LinuxPart => part.startsWith("linux:");

const SCRIPTS: Partial<Record<Part, string>> = {
  types: "check-types",
  lint: "lint",
  unit: "test",
  notices: "notices:check",
  integration: "test:integration",
  ui: "test:ui",
};

function showFailure(name: string, log: string, content = readFileSync(log, "utf8")): void {
  console.log(`\n── ${name} failed; all output: ${path.relative(root, log)}`);
  console.log(failureLines(content).map((line) => `  ${line}`).join("\n"));
}

/** Runs the npm script of a part, its output in the part's log. */
async function runScript(part: Part, args: string[] = []): Promise<Result> {
  const began = Date.now();
  const log = logOf(part);
  const output = createWriteStream(log);
  const windows = process.platform === "win32";
  const child = spawn(windows ? "npm.cmd" : "npm", ["run", SCRIPTS[part]!, ...(args.length > 0 ? ["--", ...args] : [])], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    shell: windows,
  });
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });
  const code = await new Promise<number | null>((resolve) => {
    child.on("error", () => resolve(null));
    child.on("close", resolve);
  });
  await new Promise<void>((resolve) => output.end(resolve));
  const result: Result = { part, state: code === 0 ? "ok" : "failed", seconds: (Date.now() - began) / 1000 };
  report(result);
  if (code !== 0) {
    showFailure(part, log);
  }
  return result;
}

function report(result: Result): void {
  const words = { ok: "passed", failed: "failed", gap: "not checked", skipped: "skipped" };
  const time = result.seconds === undefined ? "" : ` (${duration(result.seconds)})`;
  console.log(`${result.part}: ${words[result.state]}${time}${result.note ? `: ${result.note}` : ""}`);
}

/** Asks on a terminal; elsewhere the answer is no, and --download says yes. */
async function mayDownload(what: string, options: Options): Promise<boolean> {
  if (options.download) {
    return true;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return false;
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await terminal.question(`Missing: ${what}\nDownload? [y/N] `)).trim());
  } finally {
    terminal.close();
  }
}

async function main(args: string[]): Promise<number> {
  if (args.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseArgs(args);
  rmSync(logs, { recursive: true, force: true });
  mkdirSync(logs, { recursive: true });
  const results: Result[] = [];
  const add = (result: Result): void => {
    results.push(result);
    report(result);
  };

  // What is missing is settled at the start, so that nothing asks in the middle of a long run.
  const cannot = (part: Part, note: string): void => add({ part, state: options.chosen ? "failed" : "gap", note });
  let codeql = options.parts.includes("codeql");
  let linux = options.parts.filter(isLinuxPart);
  const codeqlDownload = codeql ? missingCodeql() : undefined;
  if (codeqlDownload && !(await mayDownload(codeqlDownload, options))) {
    codeql = false;
    cannot("codeql", "CodeQL is not downloaded; npm run pr:check -- codeql --download does it");
    console.log(`  ${codeqlDownload}`);
  }
  if (linux.length > 0 && process.platform === "linux" && !options.chosen) {
    linux.forEach((part) => add({ part, state: "skipped", note: "this is Linux already" }));
    linux = [];
  }
  const docker = linux.length > 0 ? noDocker() : undefined;
  if (docker) {
    linux.forEach((part) => cannot(part, docker));
    linux = [];
  }
  const imageDownload = linux.length > 0 ? missingImage() : undefined;
  if (imageDownload && !(await mayDownload(imageDownload, options))) {
    linux.forEach((part) => cannot(part, "the Linux image is not built; npm run pr:check -- linux --download does it"));
    console.log(`  ${imageDownload}`);
    linux = [];
  }

  const finish = (): number => {
    console.log(`\n${summary(results)}`);
    return exitCode(results);
  };

  const quick = options.parts.filter((part) => ["types", "lint", "unit", "notices"].includes(part));
  results.push(...(await Promise.all(quick.map((part) => runScript(part)))));
  if (results.some((result) => quick.includes(result.part as Part) && result.state === "failed")) {
    const left = [...(codeql ? ["codeql"] : []), ...options.parts.filter((part) => part === "integration" || part === "ui"), ...linux];
    left.forEach((part) => results.push({ part, state: "gap", note: "not started: fix the quick checks first" }));
    return finish();
  }

  // One after the other: each keeps several CPUs busy, and the tests measure time.
  if (codeql) {
    const began = Date.now();
    try {
      if (codeqlDownload) {
        await installCodeql();
      }
      add({ ...(await runCodeql(options, logOf("codeql"))), seconds: (Date.now() - began) / 1000 });
    } catch (error) {
      add({ part: "codeql", state: "failed", note: `${String(error)}; see ${path.relative(root, logOf("codeql"))}` });
    }
  }
  for (const part of options.parts.filter((p) => p === "integration" || p === "ui")) {
    results.push(await runScript(part, part === "ui" && options.uiFilter ? [options.uiFilter] : []));
  }
  if (linux.length > 0) {
    const log = logOf("linux");
    try {
      if (imageDownload) {
        console.log("Building the Linux image");
        await buildImage(logOf("linux-image"));
      }
      const warning = lowDockerDisk();
      if (warning) {
        console.log(`! ${warning}`);
      }
      const content = await runLinux(linux, options, log);
      for (const result of content) {
        add(result);
        if (result.state === "failed" && !result.note) {
          showFailure(result.part, log, linuxStepLog(readFileSync(log, "utf8"), result.part as LinuxPart));
          console.log(`  Screenshots and logs: ${path.relative(root, linuxReports)}`);
        }
      }
    } catch (error) {
      linux.forEach((part) => add({ part, state: "failed", note: `${String(error)}; see ${path.relative(root, logs)}` }));
    }
  }
  return finish();
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
