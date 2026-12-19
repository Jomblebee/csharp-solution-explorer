// Runs the integration suite in a real VS Code: builds the extension and the suite, copies the
// TaskFlow sample into a scratch workspace, starts VS Code with its own profile under .vscode-test/
// and collects the log files of every output channel afterwards.
//
//   npm run test:integration
//
// Environment:
//   CSE_VSCODE_PATH   VS Code executable to test with (the Electron binary, e.g. .../vscode/code).
//                     Unset: @vscode/test-electron downloads the latest stable into .vscode-test/.
//   CSE_IT_SHOW=1     Show the VS Code window. By default it runs on a virtual display (xvfb-run)
//                     on Linux when one is available, so nothing appears on the desktop.
//   CSE_IT_GREP       Only run the tests whose name contains this text.
//
// The profile under .vscode-test/user-data is kept between runs, so the downloaded Roslyn server
// and debugger stay cached; the workspace and the logs are fresh every time.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";
import { build } from "esbuild";

const root = path.resolve(__dirname, "..", "..");
const testRoot = path.join(root, ".vscode-test");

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

function copyWorkspace(): string {
  const source = path.join(root, "samples", "TaskFlow");
  const target = path.join(testRoot, "workspace", "TaskFlow");
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, {
    recursive: true,
    filter: (src) => !["bin", "obj", ".vs"].includes(path.basename(src)),
  });
  return target;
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

  const workspace = copyWorkspace();
  console.log(`Workspace: ${workspace}\nLogs:      ${logsPath}`);

  let exitCode = 1;
  try {
    exitCode = await runTests({
      vscodeExecutablePath: process.env.CSE_VSCODE_PATH || undefined,
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(outDir, "suite", "index.js"),
      extensionTestsEnv: {
        CSE_IT_WORKSPACE: workspace,
        CSE_IT_LOGS: logsPath,
        CSE_IT_GREP: process.env.CSE_IT_GREP ?? "",
        // English dotnet output, whatever the machine's locale: the tests match on it.
        DOTNET_CLI_UI_LANGUAGE: "en",
      },
      launchArgs: [
        workspace,
        "--disable-extensions",
        "--skip-welcome",
        "--skip-release-notes",
        "--disable-gpu",
        `--logsPath=${logsPath}`,
      ],
    });
  } catch (error) {
    console.error(error);
  }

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
