// The performance run: how often the extension's busy spots run, and for how long, while a large
// solution is opened, analysed, built and edited in a real VS Code. It writes a solution full of
// warnings (scripts/errorList/generateStressSolution.ts), starts VS Code on it with the extension
// and lets suite/index.ts go through the phases; then it prints, per phase, each counter (how
// often, all runs together, the longest run) and how long the extension host's event loop was
// blocked at worst.
//
//   npm run bench:extension                                  # 20 projects × 50 files (~20,000 entries)
//   npm run bench:extension -- --projects 40 --files 50      # ~40,000 entries
//   npm run bench:extension -- --save before                 # keeps the result in .bench/extension-before.json
//   npm run bench:extension -- --compare before              # measures again and compares with it
//
// Takes several minutes: the language server restores, loads and analyses the whole solution, and
// the solution is built once. Shares the integration tests' VS Code profile (.vscode-test/), so the
// server is downloaded only once. Not part of CI; the numbers depend on the machine.

import { spawnSync } from "node:child_process";
import { cpus } from "node:os";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";
import { build } from "esbuild";
import { writeStressSolution } from "../../scripts/errorList/generateStressSolution.js";
import type { PerfEntry, PerfSnapshot } from "../../src/shared/perfStats.js";
import { userDataDir } from "../integration/profile.js";

interface Phase {
  name: string;
  note: string;
  snapshot: PerfSnapshot;
}
interface Report {
  label?: string;
  date: string;
  commit: string;
  machine: string;
  size: { projects: number; files: number };
  phases: Phase[];
}

const root = path.resolve(__dirname, "..", "..");
const testRoot = path.join(root, ".vscode-test");
const resultsDir = path.join(root, ".bench");

function parseOptions(args: string[]): { projects: number; files: number; save?: string; compare?: string } {
  const options: { projects: number; files: number; save?: string; compare?: string } = { projects: 20, files: 50 };
  for (let i = 0; i < args.length; i++) {
    const [key, value] = [args[i], args[i + 1]];
    if ((key === "--projects" || key === "--files") && Number(value) > 0) {
      options[key === "--projects" ? "projects" : "files"] = Number(value);
    } else if ((key === "--save" || key === "--compare") && value) {
      options[key === "--save" ? "save" : "compare"] = value;
    } else {
      throw new Error(`Unknown argument: ${key}\nUsage: [--projects N] [--files N] [--save name] [--compare name]`);
    }
    i++;
  }
  return options;
}

function commit(): string {
  const sha = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
  const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout.trim() !== "";
  return dirty ? `${sha} + uncommitted changes` : sha;
}

const ms = (value: number): string => (value >= 100 ? `${Math.round(value)} ms` : `${value.toFixed(1)} ms`);

function printPhase(phase: Phase, before?: Phase): void {
  const { snapshot } = phase;
  const loop = snapshot.eventLoopDelay;
  console.log(`\n■ ${phase.name}`);
  console.log(`  ${phase.note}; ${Math.round(snapshot.elapsedMs / 1000)} s`);
  if (loop) {
    const old = before?.snapshot.eventLoopDelay;
    const was = old ? ` (before: longest ${ms(old.maxMs)}, 99% ${ms(old.p99Ms)})` : "";
    console.log(`  extension host blocked: longest ${ms(loop.maxMs)}, 99% of the time under ${ms(loop.p99Ms)}${was}`);
  }
  const rows = Object.entries(snapshot.entries).sort(([, a], [, b]) => b.totalMs - a.totalMs || b.count - a.count);
  const width = Math.max(...rows.map(([name]) => name.length), 30);
  const header = `  ${"".padEnd(width)}${"times".padStart(8)}${"all".padStart(11)}${"longest".padStart(11)}`;
  console.log(before ? `${header}${"before: times".padStart(16)}${"all".padStart(11)}` : header);
  for (const [name, entry] of rows) {
    const timedEntry = entry.totalMs > 0 || entry.maxMs > 0;
    let line = `  ${name.padEnd(width)}${String(entry.count).padStart(8)}${(timedEntry ? ms(entry.totalMs) : "").padStart(11)}${(timedEntry ? ms(entry.maxMs) : "").padStart(11)}`;
    if (before) {
      const old: PerfEntry | undefined = before.snapshot.entries[name];
      line += `${String(old?.count ?? 0).padStart(16)}${(old && timedEntry ? ms(old.totalMs) : "").padStart(11)}`;
    }
    console.log(line);
  }
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const before: Report | undefined = options.compare
    ? JSON.parse(readFileSync(path.join(resultsDir, `extension-${options.compare}.json`), "utf8"))
    : undefined;
  const size = before?.size ?? { projects: options.projects, files: options.files };

  const extensionBuild = spawnSync(process.execPath, [path.join(root, "esbuild.js")], { cwd: root, stdio: "inherit" });
  if (extensionBuild.status !== 0) {
    throw new Error("Building the extension failed.");
  }
  const outDir = path.join(testRoot, "out-perf");
  await build({
    entryPoints: [path.join(__dirname, "suite", "index.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: path.join(outDir, "suite", "index.js"),
    external: ["vscode"],
    logLevel: "warning",
  });

  const workspace = path.join(testRoot, "perf-workspace", "ErrorListStress");
  writeStressSolution(workspace, { ...size, errors: 10 });
  const reportFile = path.join(testRoot, "perf-workspace", "report.json");
  rmSync(reportFile, { force: true });
  console.log(`Solution: ${size.projects} projects × ${size.files} files, ${path.relative(root, workspace)}`);

  const exitCode = await runTests({
    vscodeExecutablePath: process.env.CSE_VSCODE_PATH || undefined,
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(outDir, "suite", "index.js"),
    extensionTestsEnv: { CSE_PERF_WORKSPACE: workspace, CSE_PERF_REPORT: reportFile, DOTNET_CLI_UI_LANGUAGE: "en" },
    launchArgs: [workspace, "--disable-extensions", "--skip-welcome", "--skip-release-notes", `--user-data-dir=${userDataDir}`],
  });
  if (exitCode !== 0 || !existsSync(reportFile)) {
    throw new Error(`The performance run failed (exit code ${exitCode}).`);
  }

  const report: Report = {
    label: options.save,
    date: new Date().toISOString(),
    commit: commit(),
    machine: cpus()[0]?.model ?? "unknown",
    size,
    phases: (JSON.parse(readFileSync(reportFile, "utf8")) as { phases: Phase[] }).phases,
  };
  console.log(`\nPerformance run, ${report.commit}, ${report.machine}`);
  if (before) {
    console.log(`Compared with "${before.label}" (${before.date}, ${before.commit})`);
  }
  for (const phase of report.phases) {
    printPhase(phase, before?.phases.find((old) => old.name === phase.name));
  }
  if (options.save) {
    mkdirSync(resultsDir, { recursive: true });
    const file = path.join(resultsDir, `extension-${options.save}.json`);
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`\nSaved as "${options.save}" (${path.relative(root, file)}); compare with --compare ${options.save}.`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
