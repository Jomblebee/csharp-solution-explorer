// The .NET debug proxy, which knows the C# side of a WebAssembly page. The project's own server only
// starts it for fixed ports of Firefox, so it is started here, from the package the project references.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { detachedSpawnOptions, killTree } from "../../shared/killProcess.js";

const PACKAGES = ["Microsoft.AspNetCore.Components.WebAssembly.DevServer", "Microsoft.AspNetCore.Components.WebAssembly.Server"];
const HOST = "tools/BlazorDebugProxy/BrowserDebugHost.dll";
const START_TIMEOUT_MS = 10_000;

/** Where a project's restore put the proxy; undefined when none of its packages has one (.NET 11 and later). */
export function proxyCandidates(assetsJson: string): string[] {
  const assets = JSON.parse(assetsJson) as { packageFolders?: Record<string, unknown>; libraries?: Record<string, { path?: string }> };
  const wanted = new Set(PACKAGES.map((name) => name.toLowerCase()));
  return Object.entries(assets.libraries ?? {})
    .filter(([id]) => wanted.has(id.split("/")[0].toLowerCase()))
    .flatMap(([, library]) => Object.keys(assets.packageFolders ?? {}).map((folder) => path.join(folder, library.path ?? "", HOST)));
}

export function findDebugProxy(assetsFile: string): string | undefined {
  try {
    return proxyCandidates(readFileSync(assetsFile, "utf8")).find((file) => existsSync(file));
  } catch {
    return undefined;
  }
}

export interface DebugProxyHost {
  port: number;
  dispose: () => void;
}

/** Starts the proxy for a browser whose debugging port is `browserPort`. */
export function startDebugProxy(host: string, browserPort: number, log: (output: string) => void = () => {}): Promise<DebugProxyHost> {
  const child: ChildProcess = spawn(
    "dotnet",
    // The proxy ends with the extension host, whatever happens to it. DevToolsUrl is for Chrome, but required.
    ["exec", host, "--IsFirefoxDebugging", "True", "--FirefoxProxyPort", "0", "--FirefoxDebugPort", String(browserPort)].concat(
      ["--DevToolsUrl", "http://127.0.0.1:1", "--OwnerPid", String(process.pid)],
    ),
    {
      // Every connection, so every page, blocks threads until the proxy ends; the default is one per core. Hexadecimal.
      env: { ...process.env, DOTNET_ThreadPool_ForceMinWorkerThreads: "200" },
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
      ...detachedSpawnOptions,
    },
  );
  const dispose = (): void => {
    if (child.exitCode === null && child.signalCode === null) {
      killTree(child);
    }
  };
  return new Promise((resolve, reject) => {
    const fail = (reason: string): void => {
      clearTimeout(timer);
      dispose();
      reject(new Error(`The .NET debug proxy did not start: ${reason}`));
    };
    const timer = setTimeout(() => fail("no answer"), START_TIMEOUT_MS);
    let output = "";
    child.on("error", (err) => fail(err.message));
    child.on("exit", (code) => fail(`exit code ${code}`));
    child.stdout?.on("data", (chunk: Buffer) => {
      const crash = /FirefoxMonoProxy crashed with (?!.*SocketException)[^]*|OnCommand for id[^]*/.exec(chunk.toString("utf8"));
      if (crash) {
        log(`The .NET debug proxy gave up a connection: ${crash[0].slice(0, 2_000)}`);
      }
      output = (output + chunk.toString("utf8")).slice(-4_000);
      const port = /firefox now listening on tcp:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1];
      if (port) {
        clearTimeout(timer);
        resolve({ port: Number(port), dispose });
      }
    });
  });
}
