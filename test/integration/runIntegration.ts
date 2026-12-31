// Runs the integration suite in a real VS Code: builds the extension and the suite, copies the
// TaskFlow sample into a scratch workspace and starts VS Code with its own profile under .vscode-test/
// once per scenario, then collects the log files of every output channel. The scenarios (see
// suite/harness.ts) run in this order:
//   several  the sample with its three solutions; most tests run here
//   single   a copy with only TaskFlow.slnx
//   mscsharp Microsoft's slnWithCsproj test asset (test/integration/assets/vscode-csharp), for the
//            language-server tests ported from dotnet/vscode-csharp
// There is no "reopen" scenario: an extension-test window never writes its workspace state to
// disk, so what a reopened folder remembers is covered by the unit tests instead.
//
//   npm run test:integration
//
// Environment:
//   CSE_VSCODE_PATH   VS Code executable to test with (the Electron binary, e.g. .../vscode/code).
//                     Unset: @vscode/test-electron downloads a VS Code into .vscode-test/.
//                     `npm run vscodium` downloads a VSCodium and prints the path to set here.
//   CSE_VSCODE_VERSION Which VS Code to download when CSE_VSCODE_PATH is unset: "stable" (the
//                     default), "insiders" (what ships next), "minimum" (the oldest supported one,
//                     engines.vscode in package.json; the nightly run tests these two) or a
//                     version such as "1.100.0".
//   CSE_IT_SHOW=1     Show the VS Code window. By default it runs on a virtual display (xvfb-run)
//                     on Linux when one is available, so nothing appears on the desktop, and on
//                     macOS in the background, so it never takes the focus (see background.ts).
//   CSE_IT_GREP       Only run the tests whose name contains this text (setup tests always run).
//   CSE_IT_SCENARIOS  Comma-separated scenarios to run, e.g. "single"; unset runs all of them.
//
//   CSE_IT_SKIP_BROWSER  Skip the tests that open a Chromium browser; the value is the reason shown.
//                     On CI (CI is set) they otherwise fail when there is no such browser.
//
// The profile under .vscode-test/user-data (see userDataDir) is kept between runs, so the downloaded Roslyn server
// and debugger stay cached; the workspace and the logs are fresh every time. Each run copies the
// workspace to a new path, so VS Code remembers nothing from an earlier run for it.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";
import { build } from "esbuild";
import { minimumVsCode } from "../../scripts/minimumVsCode.js";
import { backgroundExecutable } from "./background.js";
import { userDataDir } from "./profile.js";

const root = path.resolve(__dirname, "..", "..");
const testRoot = path.join(root, ".vscode-test");

/** The VS Code version to download; "minimum" is engines.vscode from package.json. */
function vscodeVersion(): string | undefined {
  const requested = process.env.CSE_VSCODE_VERSION || undefined;
  return requested === "minimum" ? minimumVsCode(readFileSync(path.join(root, "package.json"), "utf8")) : requested;
}

function relaunchOnVirtualDisplay(): void {
  if (process.platform !== "linux" || process.env.CSE_IT_SHOW === "1" || process.env.CSE_IT_XVFB === "1") {
    return;
  }
  if (spawnSync("sh", ["-c", "command -v xvfb-run"], { stdio: "ignore" }).status !== 0) {
    return;
  }
  // Without these VS Code would still find the real desktop through Wayland.
  const env: NodeJS.ProcessEnv = { ...process.env, CSE_IT_XVFB: "1" };
  delete env.WAYLAND_DISPLAY;
  const result = spawnSync(
    "xvfb-run",
    ["-a", "-s", "-screen 0 1920x1080x24", process.execPath, ...process.execArgv, __filename],
    { stdio: "inherit", env },
  );
  process.exit(result.status ?? 1);
}

const SCENARIOS = ["several", "single", "mscsharp"] as const;
type Scenario = (typeof SCENARIOS)[number];

/** A fresh copy of the TaskFlow sample under `.vscode-test/workspace/<run>/<name>/TaskFlow`. */
function copyWorkspace(run: string, name: string): string {
  const source = path.join(root, "samples", "TaskFlow");
  const target = path.join(testRoot, "workspace", run, name, "TaskFlow");
  cpSync(source, target, {
    recursive: true,
    filter: (src) => !["bin", "obj", ".vs"].includes(path.basename(src)),
  });
  return target;
}

/**
 * Where the `mscsharp` workspace goes: `.vscode-test/workspace` like the others, unless the path of
 * this checkout holds a `#` or `;`. MSBuild writes the project directory as it is into the generated
 * .editorconfig (`build_property.ProjectDir`), where Roslyn takes `#` or `;` for the start of a
 * comment; analyzers that use it, such as IDE0130 (namespace does not match folder), then see a
 * cut-off path and report nothing, and Microsoft's diagnostics tests expect IDE0130. The folder in
 * the temp directory is per checkout, so runs of two checkouts do not remove each other's workspace.
 */
const msCSharpWorkspaceRoot = /[#;]/.test(testRoot)
  ? path.join(tmpdir(), `cse-it-workspace-${createHash("sha256").update(root).digest("hex").slice(0, 8)}`)
  : path.join(testRoot, "workspace");


/**
 * A fresh copy of Microsoft's test assets under `<msCSharpWorkspaceRoot>/<run>/<name>/vscode-csharp`;
 * returns its slnWithCsproj folder. The files around that folder (NuGet.config, Directory.Build.props
 * with the target framework, .editorconfig with `root = true`) stand in for what surrounds the asset
 * in their repository, so nothing of this repository's own configuration leaks into the workspace.
 */
function copyMsCSharpWorkspace(run: string, name: string): string {
  const source = path.join(root, "test", "integration", "assets", "vscode-csharp");
  const target = path.join(msCSharpWorkspaceRoot, run, name, "vscode-csharp");
  cpSync(source, target, {
    recursive: true,
    filter: (src) => !["bin", "obj", ".vs"].includes(path.basename(src)),
  });
  return path.join(target, "slnWithCsproj");
}

/**
 * Restores Microsoft's asset before VS Code starts, as their harness does (`restoreLspToolsHostAsync`
 * in `activateCSharpExtension`): their tests start once the server reports the projects loaded, and
 * without a restore that report comes before the server's own restore has reloaded the projects.
 */
function restoreMsCSharpWorkspace(workspace: string): void {
  const result = spawnSync("dotnet", ["restore", workspace], { stdio: "inherit", env: { ...process.env, DOTNET_CLI_UI_LANGUAGE: "en" } });
  if (result.status !== 0) {
    throw new Error(`dotnet restore of ${workspace} failed`);
  }
}

/** The workspaces of one run. */
function prepareWorkspaces(run: string): Record<Scenario, string> {
  rmSync(path.join(testRoot, "workspace"), { recursive: true, force: true });
  rmSync(msCSharpWorkspaceRoot, { recursive: true, force: true });
  const several = copyWorkspace(run, "several");
  // The `#` is on purpose: .NET cuts such a path off in places (see msCSharpWorkspaceRoot), and folders
  // such as "C# Projects" are common.
  const single = copyWorkspace(run, "C# single");
  rmSync(path.join(single, "TaskFlow.sln"));
  rmSync(path.join(single, "Nested"), { recursive: true, force: true });
  // serverOffer.ts reads what the language server says it can do from the protocol trace.
  mkdirSync(path.join(single, ".vscode"), { recursive: true });
  writeFileSync(path.join(single, ".vscode", "settings.json"), '{ "csharpSolutionExplorer.languageServer.trace.server": "verbose" }\n');
  const mscsharp = copyMsCSharpWorkspace(run, "mscsharp");
  // Microsoft's formatting tests start with "organize imports" off, which is their default and not
  // ours. Written before VS Code starts, so the server never sees another value.
  mkdirSync(path.join(mscsharp, ".vscode"), { recursive: true });
  writeFileSync(path.join(mscsharp, ".vscode", "settings.json"), '{ "csharpSolutionExplorer.languageServer.formatting.sortUsings": false }\n');
  return { several, single, mscsharp };
}

function selectedScenarios(): Scenario[] {
  const wanted = (process.env.CSE_IT_SCENARIOS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const name of wanted) {
    if (!(SCENARIOS as readonly string[]).includes(name)) {
      throw new Error(`Unknown scenario "${name}"; known: ${SCENARIOS.join(", ")}`);
    }
  }
  return wanted.length === 0 ? [...SCENARIOS] : SCENARIOS.filter((s) => wanted.includes(s));
}

/** Every output channel's log file of the run, newest window first. */
function outputLogs(logsPath: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (
        full.includes("output_logging_") ||
        full.includes(`${path.sep}jomblebee.jomblebee-csharp-solution-explorer${path.sep}`) ||
        entry === "exthost.log"
      ) {
        found.push(full);
      }
    }
  };
  if (existsSync(logsPath)) {
    walk(logsPath);
  }
  return found.sort();
}

async function main(): Promise<void> {
  relaunchOnVirtualDisplay();

  const outDir = path.join(testRoot, "out");
  const run = new Date().toISOString().replace(/[:.]/g, "-");
  const logsPath = path.join(testRoot, "logs", run);
  mkdirSync(logsPath, { recursive: true });

  const extensionBuild = spawnSync(process.execPath, [path.join(root, "esbuild.js")], { cwd: root, stdio: "inherit" });
  if (extensionBuild.status !== 0) {
    throw new Error("Building the extension failed.");
  }
  await build({
    entryPoints: [path.join(__dirname, "suite", "index.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    sourcemap: true,
    outfile: path.join(outDir, "suite", "index.js"),
    external: ["vscode"],
    logLevel: "warning",
  });

  const workspaces = prepareWorkspaces(run);
  console.log(`Workspace: ${path.dirname(path.dirname(workspaces.several))}\nLogs:      ${logsPath}`);

  // Resolved here rather than by runTests, so that macOS can start the background copy.
  const executable = backgroundExecutable(
    process.env.CSE_VSCODE_PATH ||
      (await downloadAndUnzipVSCode({ version: vscodeVersion(), extensionDevelopmentPath: root })),
  );

  const failed: Scenario[] = [];
  for (const scenario of selectedScenarios()) {
    const workspace = workspaces[scenario];
    const scenarioLogs = path.join(logsPath, scenario);
    const shown = path.relative(root, workspace);
    console.log(`\n── Scenario ${scenario}: ${shown.startsWith("..") ? workspace : shown}`);
    let exitCode = 1;
    try {
      if (scenario === "mscsharp") {
        restoreMsCSharpWorkspace(workspace);
      }
      exitCode = await runTests({
        vscodeExecutablePath: executable,
        extensionDevelopmentPath: root,
        extensionTestsPath: path.join(outDir, "suite", "index.js"),
        extensionTestsEnv: {
          CSE_IT_WORKSPACE: workspace,
          CSE_IT_LOGS: scenarioLogs,
          CSE_IT_GREP: process.env.CSE_IT_GREP ?? "",
          CSE_IT_SCENARIO: scenario,
          // F5 opens a browser in some tests: without a window, and without the user's keychain. The
          // container of `npm run pr:check` allows no sandbox.
          CSE_BROWSER_ARGS: ["--headless=new", "--use-mock-keychain", ...(process.platform === "linux" ? ["--no-sandbox"] : [])].join(" "),
          // English dotnet output, whatever the machine's locale: the tests match on it.
          DOTNET_CLI_UI_LANGUAGE: "en",
        },
        launchArgs: [
          workspace,
          "--disable-extensions",
          "--skip-welcome",
          "--skip-release-notes",
          "--disable-gpu",
          // Without this level the trace above is not written.
          ...(scenario === "single" ? ["--log=jomblebee.jomblebee-csharp-solution-explorer:trace"] : []),
          `--user-data-dir=${userDataDir}`,
          `--logsPath=${scenarioLogs}`,
          // The background copy is signed differently, so the real keychain would ask for access.
          ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
          // As Microsoft's runner does: CI machines and containers have a small /dev/shm, which can
          // crash VS Code's renderer.
          ...(process.platform === "linux" ? ["--disable-dev-shm-usage"] : []),
        ],
      });
    } catch (error) {
      console.error(error);
    }
    if (exitCode !== 0) {
      failed.push(scenario);
    }
  }
  const exitCode = failed.length === 0 ? 0 : 1;
  console.log(failed.length === 0 ? "\nAll scenarios passed." : `\nFailed scenarios: ${failed.join(", ")}`);

  const logs = outputLogs(logsPath);
  console.log(`\nLog files (${logs.length}):`);
  for (const file of logs) {
    console.log(`  ${path.relative(root, file)}`);
  }
  process.exit(exitCode);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
