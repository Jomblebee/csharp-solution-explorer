// Takes the README screenshots and the walkthrough images in a real VS Code: builds the extension,
// copies it and the TaskFlow sample to a temporary folder, starts VS Code on a virtual display and
// lets director.ts arrange each scene and capture it. The README images go to resources/screenshots/
// (left out of the package), the walkthrough's cut-outs to resources/walkthrough/ (shipped).
//
//   npm run screenshots
//
// Linux only (Xvfb). It reuses the integration tests' VS Code download and profile under
// .vscode-test/, so the Roslyn server and the debugger are not downloaded again.
//
// Why copies: a `#` in the extension's path breaks the theme and icons of a development extension,
// and in the workspace's path it breaks MSBuild's generated .editorconfig; this repository usually
// lives in a folder named "C# Solution Explorer".

import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";
import { build } from "esbuild";

const root = path.resolve(__dirname, "..", "..");
const testRoot = path.join(root, ".vscode-test");
const scratch = path.join(tmpdir(), "cse-screenshots");
const outDir = path.join(root, "resources", "screenshots");
const walkthroughDir = path.join(root, "resources", "walkthrough");
/** CDP port of the VS Code window; director.ts captures through it. */
const DEBUG_PORT = 9339;

/** Files of the extension that VS Code needs at run time (what .vscodeignore lets through). */
const RUNTIME_FILES = [
  "package.json",
  "dist",
  "media",
  "resources",
  "syntaxes",
  "language-configuration.json",
  "razor-language-configuration.json",
  "LICENSE",
];

function relaunchOnVirtualDisplay(): void {
  if (process.env.CSE_SHOT_XVFB === "1") {
    return;
  }
  if (process.platform !== "linux" || spawnSync("sh", ["-c", "command -v xvfb-run"], { stdio: "ignore" }).status !== 0) {
    throw new Error("npm run screenshots needs Linux with xvfb-run.");
  }
  const env: NodeJS.ProcessEnv = { ...process.env, CSE_SHOT_XVFB: "1" };
  delete env.WAYLAND_DISPLAY;
  const result = spawnSync(
    "xvfb-run",
    ["-a", "-s", "-screen 0 1920x1080x24", process.execPath, ...process.execArgv, __filename],
    { stdio: "inherit", env },
  );
  process.exit(result.status ?? 1);
}

function copyExtension(): string {
  const target = path.join(scratch, "extension");
  for (const entry of RUNTIME_FILES) {
    cpSync(path.join(root, entry), path.join(target, entry), { recursive: true });
  }
  return target;
}

/** TaskFlow with one solution (no start page), settings for clean pictures, and a seeded problem. */
function copyWorkspace(): string {
  const target = path.join(scratch, "TaskFlow");
  cpSync(path.join(root, "samples", "TaskFlow"), target, {
    recursive: true,
    // taskflow.db*: the database a local run of the web app leaves in its project folder.
    filter: (src) => !["bin", "obj", ".vs"].includes(path.basename(src)) && !path.basename(src).startsWith("taskflow.db"),
  });
  rmSync(path.join(target, "TaskFlow.sln"));
  rmSync(path.join(target, "Nested"), { recursive: true, force: true });
  // Replaces the sample's own settings, which name TaskFlow.sln (removed above).
  writeFileSync(
    path.join(target, ".vscode", "settings.json"),
    JSON.stringify(
      {
        "files.exclude": { "**/bin": true, "**/obj": true },
        "workbench.colorTheme": "Default Dark Modern",
        "workbench.startupEditor": "none",
        "workbench.secondarySideBar.defaultVisibility": "hidden",
        "workbench.tips.enabled": false,
        "chat.disableAIFeatures": true,
        "editor.minimap.enabled": false,
        "editor.fontSize": 14,
        "window.commandCenter": false,
        "security.workspace.trust.enabled": false,
        "extensions.ignoreRecommendations": true,
      },
      null,
      2,
    ),
  );
  // A method with one error and one warning, so the tree's problem markers and the Error List have
  // something to show. Only in the copy.
  writeFileSync(
    path.join(target, "src", "TaskFlow.Domain", "Entities", "Project.cs"),
    `using TaskFlow.Domain.Enums;

namespace TaskFlow.Domain.Entities;

public class Project
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public ICollection<AppTask> Tasks { get; set; } = [];

    public int OpenTaskCount()
    {
        var limit = 100;
        return Tasks.Count(task => task.Status != AppTaskStatus.Done)
    }
}
`,
  );
  return target;
}

async function main(): Promise<void> {
  relaunchOnVirtualDisplay();
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  if (spawnSync(process.execPath, [path.join(root, "esbuild.js")], { cwd: root, stdio: "inherit" }).status !== 0) {
    throw new Error("Building the extension failed.");
  }
  const director = path.join(scratch, "director", "index.js");
  await build({
    entryPoints: [path.join(__dirname, "director.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: director,
    external: ["vscode"],
    logLevel: "warning",
  });

  const extension = copyExtension();
  const workspace = copyWorkspace();
  // Restored up front, so the language server loads the projects once and the pictures show only
  // the seeded problems, not the ones of a half-loaded solution.
  mkdirSync(walkthroughDir, { recursive: true });
  if (spawnSync("dotnet", ["restore", path.join(workspace, "TaskFlow.slnx")], { stdio: "inherit" }).status !== 0) {
    throw new Error("dotnet restore of the screenshot workspace failed.");
  }
  const exitCode = await runTests({
    vscodeExecutablePath: process.env.CSE_VSCODE_PATH || undefined,
    extensionDevelopmentPath: extension,
    extensionTestsPath: director,
    extensionTestsEnv: {
      CSE_SHOT_OUT: outDir,
      CSE_SHOT_WALKTHROUGH: walkthroughDir,
      CSE_SHOT_WORKSPACE: workspace,
      CSE_SHOT_PORT: String(DEBUG_PORT),
      CSE_SHOT_SAMPLE: path.join(root, "samples", "TaskFlow"),
      DOTNET_CLI_UI_LANGUAGE: "en",
    },
    launchArgs: [
      workspace,
      "--disable-extensions",
      "--skip-welcome",
      "--skip-release-notes",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${path.join(testRoot, "user-data")}`,
    ],
  });
  console.log(exitCode === 0 ? `Screenshots written to ${path.relative(root, outDir)}/` : "Taking the screenshots failed.");
  process.exit(exitCode);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
