// Runs the UI tests (npm run test:ui): the smoke test and the areas in test/ui/areas/, each in a
// VS Code window of its own, side by side. A failed check leaves a screenshot in
// .vscode-test/ui/failures/ and the window's logs end up in .vscode-test/ui/logs/.
//
//   npm run test:ui                     everything
//   npm run test:ui -- <text> ...       only the checks whose "area: name" contains one of the texts
//   npm run test:ui -- --serial         one window after the other
//   npm run test:ui -- --vsix [<file>]  the smoke test against the installed .vsix (without a file:
//                                       npm run vsix builds it)

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { knownBugsSeen, Workbench, type Area } from "./area.js";
import { waitFor, Window } from "./cdp.js";
import { Workspace } from "./files.js";
import { buildExtension, root, saveLogs, start, stop, testExecutable, uiRoot } from "./vscode.js";
import { tree } from "./areas/tree.js";
import { projects } from "./areas/projects.js";
import { solution } from "./areas/solution.js";
import { nestedFolders } from "./areas/nestedFolders.js";
import { properties } from "./areas/properties.js";
import { debugKeys } from "./areas/debugKeys.js";
import { launch } from "./areas/launch.js";
import { nuget, nugetCentral } from "./areas/nuget.js";

const AREAS: Area[] = [tree, projects, solution("slnx"), solution("sln"), nestedFolders, properties, launch, debugKeys, nuget, nugetCentral];

const failures = path.join(uiRoot, "failures");
const logs = path.join(uiRoot, "logs");

interface Result {
  passed: number;
  failed: string[];
  skipped: number;
  knownBugs: Set<string>;
}

async function runArea(area: Area, filters: string[], result: Result): Promise<void> {
  const checks = area.checks.filter((check) => filters.length === 0 || filters.some((f) => `${area.name}: ${check.name}`.includes(f)));
  if (checks.length === 0) {
    return;
  }
  const began = Date.now();
  const session = await start(await area.open());
  const lines: string[] = [];
  let window: Window | undefined;
  try {
    window = await Window.connect(session.port);
    await window.resize(1400, 1600);
    const ui = new Workbench(window);
    const files = new Workspace(session.workspace, session.run);
    await ui.showSolutionExplorer();
    // The first load of the solution takes longer than later refreshes, more so with windows side by side.
    await window.see({ selector: '.monaco-list[aria-label="Solution Explorer"] .monaco-list-row' }, 60_000);
    const pristine = files.snapshot();
    for (const [index, check] of checks.entries()) {
      const title = `${area.name}: ${check.name}`;
      if (check.skip) {
        result.skipped++;
        lines.push(`skip ${title} (${check.skip})`);
        continue;
      }
      const seen: string[] = [];
      const started = Date.now();
      try {
        await ui.settleTree();
        await window.startTrace();
        const context = { window, session, files, before: files.snapshot(), ui };
        await knownBugsSeen.run(seen, () => check.run(context));
        result.passed++;
        seen.forEach((bug) => result.knownBugs.add(bug));
        const bugs = seen.map((bug) => `\n     known bug: ${bug}`);
        lines.push(`ok   ${title} (${((Date.now() - started) / 1000).toFixed(1)}s)${bugs.join("")}`);
      } catch (error) {
        result.failed.push(title);
        const file = path.join(failures, `${area.name}-${index + 1}.png`);
        await window.screenshot(file);
        const trace = await window.trace();
        writeFileSync(file.replace(/png$/, "trace.txt"), trace.join("\n"));
        lines.push(`FAIL ${title}\n     ${error instanceof Error ? error.message : String(error)}\n     Screenshot: ${path.relative(root, file)}`);
        lines.push(...trace.slice(-60).map((line) => `     | ${line}`));
      }
      // The next check starts from the same files and an empty editor area, whatever this one left.
      try {
        // Once more if it fails: a file that opens late takes the focus away from the command palette.
        await ui.reset().catch(() => ui.reset());
        if (Object.keys(files.changes(pristine)).length > 0) {
          // On Windows another program can hold a file for a moment.
          await waitFor("the files to be restored", () => {
            files.restore(pristine);
            return Promise.resolve(true);
          });
          await ui.command("C# Solution Explorer: Refresh");
        }
      } catch (error) {
        result.failed.push(`${title} (cleaning up)`);
        await window.screenshot(path.join(failures, `${area.name}-${index + 1}-cleanup.png`));
        lines.push(`FAIL cleaning up after ${title}: ${String(error)}`);
        break;
      }
    }
  } finally {
    window?.close();
    await stop(session.profile);
    saveLogs(session.profile, area.name);
    console.log(`\n── ${area.name} (${((Date.now() - began) / 1000).toFixed(0)}s)\n${lines.join("\n")}`);
  }
}

/** The smoke test keeps its own runner; it runs as a process of its own. */
function smoke(result: Result): Promise<void> {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, ["--import", "tsx", path.join(__dirname, "smoke.ts")], { cwd: root, env: process.env });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => {
      console.log(`\n── smoke\n${output.trim()}`);
      result.passed += (output.match(/^ok /gm) ?? []).length;
      if (code !== 0) {
        result.failed.push("smoke");
      }
      resolve();
    });
  });
}

/** The newest .vsix in artifacts/, after building one. */
function packageExtension(): string {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  if (spawnSync(npm, ["run", "vsix"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" }).status !== 0) {
    throw new Error("npm run vsix failed.");
  }
  const artifacts = path.join(root, "artifacts");
  const built = readdirSync(artifacts)
    .filter((name) => name.endsWith(".vsix"))
    .map((name) => path.join(artifacts, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return built[0];
}

async function main(args: string[]): Promise<boolean> {
  const began = Date.now();
  const result: Result = { passed: 0, failed: [], skipped: 0, knownBugs: new Set() };
  const vsix = args.indexOf("--vsix");
  if (vsix >= 0) {
    const file = args[vsix + 1]?.endsWith(".vsix") ? path.resolve(args[vsix + 1]) : packageExtension();
    process.env.CSE_UI_VSIX = file;
    await testExecutable();
    await smoke(result);
  } else {
    const filters = args.filter((arg) => !arg.startsWith("--"));
    rmSync(failures, { recursive: true, force: true });
    rmSync(logs, { recursive: true, force: true });
    mkdirSync(logs, { recursive: true });
    // Once, before anything runs side by side.
    buildExtension();
    process.env.CSE_UI_NOBUILD = "1";
    await testExecutable();
    const jobs: (() => Promise<void>)[] = AREAS.map((area) => () =>
      runArea(area, filters, result).catch((error: unknown) => {
        result.failed.push(area.name);
        console.log(`\nFAIL ${area.name} did not start: ${error instanceof Error ? error.stack : String(error)}`);
      }),
    );
    if (filters.length === 0 || filters.includes("smoke")) {
      jobs.unshift(() => smoke(result));
    }
    // CI runners have few cores; a window that is starved of them runs into time limits.
    const parallel = args.includes("--serial") ? 1 : Number(process.env.CSE_UI_PARALLEL) || (process.env.CI ? 2 : 3);
    await Promise.all(
      Array.from({ length: parallel }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          await job();
        }
      }),
    );
  }
  console.log(
    `\n${result.passed} passed, ${result.failed.length} failed, ${result.skipped} skipped, ${result.knownBugs.size} known bugs, ${((Date.now() - began) / 1000).toFixed(0)}s`,
  );
  for (const name of result.failed) {
    console.log(`  failed: ${name}`);
  }
  return result.failed.length === 0;
}

main(process.argv.slice(2)).then(
  (passed) => process.exit(passed ? 0 : 1),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
