// Starts and stops a VS Code (or VSCodium) with the extension and the TaskFlow sample for UI tests.
// Every start gets a fresh profile, extensions folder and workspace below .vscode-test/ui/.
//
// The debugging port gives any local program control over the window, so it is bound to 127.0.0.1
// and only ever opened on such a throwaway profile.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { minimumVsCode } from "../../scripts/minimumVsCode.js";
import { backgroundExecutable } from "../integration/background.js";
import { userDataDir } from "../integration/profile.js";
import { waitFor, Window } from "./cdp.js";

export const root = path.resolve(__dirname, "..", "..");
const testRoot = path.join(root, ".vscode-test");
export const uiRoot = path.join(testRoot, "ui");

export interface Session {
  pid: number;
  port: number;
  /** The --user-data-dir, which also identifies the processes of this session. */
  profile: string;
  /** The folder of this run; everything a test may change lies below it. */
  run: string;
  /** The folder VS Code has open. */
  workspace: string;
  /** Where files the extension moves to the trash end up; unset when that is the system's trash. */
  trash?: string;
}

export interface StartOptions {
  languageServer?: boolean;
  settings?: Record<string, unknown>;
  /** Changes the copied sample before VS Code opens it. */
  prepare?: (workspace: string) => void;
  /** More extensions to load from a folder, e.g. a test double. */
  extraExtensions?: string[];
}

// Appended to main.js of the macOS test copy (see background.ts): the extension trashes what the
// user deletes, and test runs must not fill the user's Trash. Refuses anything outside the run.
const REDIRECT_TRASH = `
import { shell as testShell } from "electron";
import * as testFs from "node:fs";
import * as testPath from "node:path";
if (process.env.CSE_UI_TRASH) {
  const trash = process.env.CSE_UI_TRASH;
  testShell.trashItem = async (item) => {
    if (!testFs.realpathSync(item).startsWith(testFs.realpathSync(testPath.dirname(trash)) + testPath.sep)) {
      throw new Error("UI test: refusing to trash a path outside of the test run");
    }
    testFs.mkdirSync(trash, { recursive: true });
    testFs.renameSync(item, testPath.join(trash, Date.now() + "-" + testPath.basename(item)));
  };
}
`;

const SETTINGS = {
  "window.menuStyle": "custom",
  "window.dialogStyle": "custom",
  "window.restoreWindows": "none",
  "files.simpleDialog.enable": true,
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  // Tooltips popping up under the pointer get in the way of the next click or drop.
  "workbench.hover.delay": 60_000,
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "workbench.enableExperiments": false,
  "update.mode": "none",
  "extensions.autoCheckUpdates": false,
  "extensions.ignoreRecommendations": true,
  "telemetry.telemetryLevel": "off",
  "chat.disableAIFeatures": true,
  "git.enabled": false,
  "csharpSolutionExplorer.debug.enabled": false,
  "csharpSolutionExplorer.nuget.checkForUpdates": false,
  "csharpSolutionExplorer.solution": "TaskFlow.slnx",
};

function processes(): { pid: number; command: string }[] {
  const output =
    process.platform === "win32"
      ? execFileSync("powershell", ["-NoProfile", "-Command", 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], { encoding: "utf8", maxBuffer: 1 << 26 })
      : execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8", maxBuffer: 1 << 26 });
  return output.split("\n").flatMap((line) => {
    const match = /^\s*(\d+) (.*)$/.exec(line.trimEnd());
    return match ? [{ pid: Number(match[1]), command: match[2] }] : [];
  });
}

/** The processes started with this profile; the main process is the one without --type. */
function processesOf(profile: string) {
  return processes().filter((p) => `${p.command} `.replaceAll('"', "").includes(`--user-data-dir=${profile} `));
}

export function isRunning(session: Session): boolean {
  return processesOf(session.profile).some((p) => p.pid === session.pid);
}

/** Ends the session's processes; a PID that now belongs to something else is left alone. */
export async function stop(profile: string): Promise<void> {
  const signal = (name: NodeJS.Signals, all: boolean): void => {
    for (const p of processesOf(profile).filter((p) => all || !p.command.includes("--type="))) {
      try {
        process.kill(p.pid, name);
      } catch {
        // Ended in the meantime.
      }
    }
  };
  signal("SIGTERM", false);
  try {
    await waitFor("VS Code to end", async () => processesOf(profile).length === 0, 10_000);
  } catch {
    signal("SIGKILL", true);
  }
}

/** Keeps the logs of a window that has ended in .vscode-test/ui/logs/<name>/. */
export function saveLogs(profile: string, name: string): void {
  const source = path.join(profile, "logs");
  if (existsSync(source)) {
    cpSync(source, path.join(uiRoot, "logs", name), { recursive: true });
  }
}

/** CSE_VSCODE_PATH, else the download of @vscode/test-electron (see runIntegration.ts). */
async function executable(): Promise<string> {
  if (process.env.CSE_VSCODE_PATH) {
    return process.env.CSE_VSCODE_PATH;
  }
  const requested = process.env.CSE_VSCODE_VERSION || undefined;
  const version = requested === "minimum" ? minimumVsCode(readFileSync(path.join(root, "package.json"), "utf8")) : requested;
  return downloadAndUnzipVSCode({ version, cachePath: testRoot, extensionDevelopmentPath: root });
}

/** True while the process that created a run folder (its PID is in the name) is alive. */
function ownerAlive(name: string): boolean {
  const pid = Number(name.split("-")[1]);
  if (!pid) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The profile of a run: in its folder, or in the temporary one where macOS's limit of ~103 bytes for socket paths asks for it. */
function profileOf(run: string): string {
  const profile = path.join(run, "p");
  return Buffer.byteLength(path.join(profile, "1.15-main.sock")) > 99
    ? path.join(tmpdir(), `cse-ui-${createHash("sha256").update(run).digest("hex").slice(0, 8)}`)
    : profile;
}

/** A new folder for one run; folders and profiles of runs that have ended are removed. */
function newRunDir(): string {
  mkdirSync(uiRoot, { recursive: true });
  const commands = processes().map((p) => p.command);
  for (const name of readdirSync(uiRoot).filter((n) => n.startsWith("run-"))) {
    // Runs starting side by side must not remove each other's folder before VS Code is up.
    if (!ownerAlive(name) && !commands.some((command) => command.includes(name))) {
      // The profile first: only the name of the run's folder tells where it is.
      rmSync(profileOf(path.join(uiRoot, name)), { recursive: true, force: true });
      rmSync(path.join(uiRoot, name), { recursive: true, force: true });
    }
  }
  return mkdtempSync(path.join(uiRoot, `run-${process.pid}-`));
}

function prepare(options: StartOptions): { run: string; profile: string; extensions: string; workspace: string } {
  const run = newRunDir();
  const profile = profileOf(run);
  const workspace = path.join(run, "TaskFlow");
  cpSync(path.join(root, "samples", "TaskFlow"), workspace, {
    recursive: true,
    filter: (src) => !["bin", "obj", ".vs"].includes(path.basename(src)) && !path.basename(src).startsWith("taskflow.db"),
  });
  options.prepare?.(workspace);
  mkdirSync(path.join(profile, "User"), { recursive: true });
  writeFileSync(
    path.join(profile, "User", "settings.json"),
    JSON.stringify(
      { ...SETTINGS, "csharpSolutionExplorer.languageServer.enabled": options.languageServer === true, ...options.settings },
      null,
      2,
    ),
  );
  if (options.languageServer) {
    // Reuse the server the integration tests downloaded.
    const storage = path.join("User", "globalStorage", "jomblebee.jomblebee-csharp-solution-explorer");
    if (existsSync(path.join(userDataDir, storage))) {
      cpSync(path.join(userDataDir, storage), path.join(profile, storage), { recursive: true });
    } else {
      console.log("No cached language server (npm run test:integration downloads one); the extension will download it.");
    }
  }
  return { run, profile, extensions: path.join(run, "ext"), workspace };
}

/** Builds the extension, unless the caller already did (CSE_UI_NOBUILD=1). */
export function buildExtension(): void {
  if (spawnSync(process.execPath, [path.join(root, "esbuild.js")], { cwd: root, stdio: "inherit" }).status !== 0) {
    throw new Error("Building the extension failed.");
  }
}

/** The editor executable to start: on macOS the background copy. */
export async function testExecutable(): Promise<string> {
  return backgroundExecutable(await executable(), REDIRECT_TRASH);
}

/** Installs a .vsix into an extensions folder of its own with the editor's command line. */
function installVsix(exe: string, vsix: string, extensions: string, profile: string): void {
  const dir = path.dirname(exe);
  const app = [path.join(dir, "..", "Resources", "app"), path.join(dir, "resources", "app")]
    .concat(readdirSync(dir).map((name) => path.join(dir, name, "resources", "app")))
    .find((candidate) => existsSync(path.join(candidate, "out", "cli.js")));
  if (!app) {
    throw new Error(`No command line interface found next to ${exe}`);
  }
  const result = spawnSync(
    exe,
    [path.join(app, "out", "cli.js"), "--install-extension", vsix, `--extensions-dir=${extensions}`, `--user-data-dir=${profile}`],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", VSCODE_DEV: "" }, encoding: "utf8", timeout: 120_000 },
  );
  if (result.status !== 0 || !readdirSync(extensions).some((name) => name.startsWith("jomblebee."))) {
    throw new Error(`Installing ${vsix} failed:\n${result.stdout}${result.stderr}`);
  }
  console.log(`Installed ${path.basename(vsix)} into ${extensions}`);
}

/** Builds the extension, starts VS Code and returns once the window shows the extension. */
export async function start(languageServerOrOptions: boolean | StartOptions = false): Promise<Session> {
  const options = typeof languageServerOrOptions === "boolean" ? { languageServer: languageServerOrOptions } : languageServerOrOptions;
  // CSE_UI_VSIX: test the packaged extension, installed like a user's, instead of the source folder.
  const vsix = process.env.CSE_UI_VSIX;
  if (!vsix && process.env.CSE_UI_NOBUILD !== "1") {
    buildExtension();
  }
  const exe = await testExecutable();
  const { run, profile, extensions, workspace } = prepare(options);
  if (vsix) {
    installVsix(exe, path.resolve(vsix), extensions, profile);
  }
  // Linux takes the trash from XDG_DATA_HOME; macOS uses the redirect in the test copy.
  const copied = exe.startsWith(path.join(testRoot, "background") + path.sep);
  const trash =
    process.platform === "linux" ? path.join(run, "xdg", "Trash", "files") : copied ? path.join(run, "trash") : undefined;
  const args = [
    workspace,
    `--user-data-dir=${profile}`,
    `--extensions-dir=${extensions}`,
    ...[...(vsix ? [] : [root]), ...(options.extraExtensions ?? [])].map((dir) => `--extensionDevelopmentPath=${dir}`),
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    "--use-inmemory-secretstorage",
    "--use-mock-keychain",
    "--disable-workspace-trust",
    "--skip-welcome",
    "--skip-release-notes",
    "--disable-updates",
    // The window may be covered or in the background while it is driven.
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-features=CalculateNativeWinOcclusion",
    ...(process.platform === "linux" ? ["--disable-dev-shm-usage"] : []),
    // As @vscode/test-electron does: CI runners do not allow Chromium's sandbox to set itself up.
    ...(process.platform === "linux" && process.env.CI ? ["--no-sandbox"] : []),
  ];
  // Set when this runs in a terminal of VS Code itself; it would turn the executable into plain Node.
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.DOTNET_CLI_UI_LANGUAGE = "en";
  if (process.platform === "linux") {
    env.XDG_DATA_HOME = path.join(run, "xdg");
  } else if (copied) {
    env.CSE_UI_TRASH = trash;
  }
  spawn(exe, args, { env, detached: true, stdio: "ignore" }).unref();
  // Ctrl+C while it starts must not leave a window behind.
  const abort = (): void => void stop(profile).then(() => process.exit(130));
  process.once("SIGINT", abort);
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    const port = await waitFor("the debugging port", async () => (existsSync(portFile) ? Number(readFileSync(portFile, "utf8").split("\n")[0]) : 0), 60_000);
    const main = await waitFor("the VS Code process", async () => processesOf(profile).find((p) => !p.command.includes("--type=")));
    const window = await Window.connect(port);
    try {
      // The Testing icon arrives late, once the sample's tests are found, and moves the icons below it.
      for (const view of ["C# Solution Explorer", "Testing"]) {
        await window.see({ selector: `.activitybar [aria-label^="${view}"]` }, 60_000);
      }
    } finally {
      window.close();
    }
    return { pid: main.pid, port, profile, run, workspace, trash };
  } catch (error) {
    await stop(profile);
    saveLogs(profile, `not-started-${path.basename(run)}`);
    throw error;
  } finally {
    process.removeListener("SIGINT", abort);
  }
}
