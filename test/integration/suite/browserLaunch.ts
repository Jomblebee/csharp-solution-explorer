import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { hostEnv } from "../../../src/browser/browserSettings";
import { answers as portAnswers } from "../../../src/browser/window/readiness";
import { findBrowsers } from "../../../src/browser/catalog";
import { outputChannelText, skippedScenarioTest, test, waitFor } from "./harness";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

// F5 with a browser. runIntegration.ts makes the browser start without a window.

const DEBUG_SECTION = "csharpSolutionExplorer.debug";
const DEBUG_TYPE = "csharp-netcoredbg";
const WASM_VERSION = "10.0.8";

const chromium = findBrowsers(hostEnv()).find((browser) => browser.family === "chromium");
const nugetPackages = process.env.NUGET_PACKAGES ?? path.join(os.homedir(), ".nuget", "packages");
const hasPackage = (name: string): boolean => existsSync(path.join(nugetPackages, name.toLowerCase(), WASM_VERSION));

/**
 * Needs a Chromium browser and the packages, and downloads neither on a developer's machine. On CI,
 * where the packages are downloaded, a missing browser is a failure unless CSE_IT_SKIP_BROWSER gives
 * the reason for doing without these tests.
 */
export function browserTest(name: string, packages: string[], body: () => Promise<void>): void {
  const missing = process.env.CI ? [] : packages.filter((one) => !hasPackage(one));
  const reason =
    process.env.CSE_IT_SKIP_BROWSER ||
    (missing.length > 0 ? `not in the NuGet cache: ${missing.join(", ")}` : undefined) ||
    (!chromium && !process.env.CI ? "no Chromium browser installed" : undefined);
  if (reason) {
    skippedScenarioTest("several", name, reason, body);
    return;
  }
  test(name, 300_000, async () => {
    assert.ok(chromium, "no Chromium browser installed (CSE_IT_SKIP_BROWSER=<reason> skips these tests)");
    await body();
  });
}

/**
 * A port nothing answers at: F5 asks before it uses a taken one, and no one is there to say yes. Below
 * the ports systems hand out themselves, so that none is lost while a program restarts.
 */
export const freePort = (() => {
  let next = 20_000 + Math.floor(Math.random() * 1_000) * 10;
  return async (): Promise<number> => {
    while (await portAnswers({ url: "", host: "localhost", port: next })) {
      next++;
    }
    return next++;
  };
})();

export function launchSettings(port: number, launchUrl?: string, launchBrowser = true): string {
  const profile = {
    commandName: "Project",
    launchBrowser,
    launchUrl,
    applicationUrl: `http://localhost:${port}`,
    environmentVariables: { ASPNETCORE_ENVIRONMENT: "Development" },
  };
  return JSON.stringify({ profiles: { http: profile } });
}

/** Writes a project into the scratch workspace and returns the path of `main`. */
export function writeProject(files: Record<string, string>, main: string): string {
  const root = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return path.join(root, main);
}

export const project = (sdk: string, items: string): string => `<Project Sdk="${sdk}">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
${items}
  </ItemGroup>
</Project>
`;
const reference = (name: string): string => `    <PackageReference Include="${name}" Version="${WASM_VERSION}" />`;

function writeWebProject(name: string, port: number): string {
  return writeProject(
    {
      [`${name}/${name}.csproj`]: project("Microsoft.NET.Sdk.Web", ""),
      [`${name}/Program.cs`]:
        'var app = WebApplication.CreateBuilder(args).Build();\napp.MapGet("/hello", () => Results.Content("<h1>hello</h1>", "text/html"));\napp.Run();\n',
      [`${name}/Properties/launchSettings.json`]: launchSettings(port, "hello"),
    },
    `${name}/${name}.csproj`,
  );
}

export const windows = (action?: "closePages"): Thenable<{ windows: number; urls: string[] }> =>
  vscode.commands.executeCommand("csharpSolutionExplorer.internal.browserWindows", action);

export const answers = (url: string): Promise<boolean> =>
  fetch(url).then(
    () => true,
    () => false,
  );

const programs = new Set<vscode.DebugSession>();
vscode.debug.onDidStartDebugSession((session) => programs.add(session));
vscode.debug.onDidTerminateDebugSession((session) => programs.delete(session));

export const waitForPage = (url: string): Promise<true> => {
  // As the browser writes it: with a slash for the start page.
  const { href } = new URL(url);
  return waitFor(`the page ${href}`, 120_000, async () => ((await windows()).urls.includes(href) ? true : undefined));
};

async function waitForEnd(url: string): Promise<void> {
  await waitFor("every debug session to end", 30_000, () => (programs.size === 0 ? true : undefined));
  await waitFor("the server to stop", 15_000, async () => ((await answers(url)) ? undefined : true));
  assert.deepEqual(await windows(), { windows: 0, urls: [] });
}

async function stopEverything(): Promise<void> {
  await vscode.workspace.getConfiguration(DEBUG_SECTION).update("f5Console", undefined, vscode.ConfigurationTarget.Workspace);
  await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", undefined);
  vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
  await vscode.debug.stopDebugging();
  await waitFor("the clean-up", 30_000, () => (programs.size === 0 ? true : undefined)).catch(() => undefined);
}

function start(projectPath: string, noDebug = false): Thenable<boolean> {
  return vscode.debug.startDebugging(
    vscode.workspace.workspaceFolders?.[0],
    { type: DEBUG_TYPE, request: "launch", name: `Integration: ${path.basename(projectPath, ".csproj")}`, project: projectPath },
    { noDebug },
  );
}

browserTest("F5 opens the browser; closing its window ends the program", [], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  try {
    assert.ok(await start(writeWebProject("ItBrowserClose", port)));
    await waitForPage(`${url}/hello`);
    await windows("closePages");
    await waitForEnd(url);
  } finally {
    await stopEverything();
  }
});

/** How often the log says the browser was opened or reloaded at `url`. */
export const logged = (what: "opening" | "reloading", url: string): number =>
  outputChannelText("C# Debugger").split(`Browser: ${what} ${url}`).length - 1;

/** Restarts the running program, for the `times`th time, and checks that it got the window it had. */
async function restart(url: string, times = 1): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.debug.restart");
  await waitFor("the page to be reloaded", 60_000, () => (logged("reloading", url) === times ? true : undefined));
  await waitForPage(url);
  assert.equal(logged("opening", url), 1, "the restart opened a second window");
}

browserTest("Ctrl+F5 opens the browser; a restart keeps the window and stopping closes it", [], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  try {
    assert.ok(await start(writeWebProject("ItBrowserStop", port), true));
    await waitForPage(`${url}/hello`);
    await restart(`${url}/hello`);
    await vscode.debug.stopDebugging();
    await waitForEnd(url);
  } finally {
    await stopEverything();
  }
});

/** Presses F5 as configured: `f5Console` set, `project` the startup project. */
async function pressF5(projectPath: string, console: string, command = "start"): Promise<void> {
  const config = vscode.workspace.getConfiguration(DEBUG_SECTION);
  await config.update("f5Console", console, vscode.ConfigurationTarget.Workspace);
  await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", projectPath);
  await vscode.commands.executeCommand(`csharpSolutionExplorer.debug.${command}`);
}

browserTest("F5 in a terminal opens the browser, over a restart too; closing it ends the program", [], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  try {
    // The external terminal, the default, goes the same way but would open a window on the desktop.
    await pressF5(writeWebProject("ItBrowserTerminal", port), "integratedTerminal");
    await waitForPage(`${url}/hello`);
    await restart(`${url}/hello`);
    await windows("closePages");
    await waitForEnd(url);
  } finally {
    await stopEverything();
  }
});

/** A component whose first line of its own runs before anything of the page is shown. */
const PROBE = `<h1>@title</h1>

@code {
    private string title = "";

    protected override void OnInitialized()
    {
        var where = OperatingSystem.IsBrowser() ? "browser" : "server";
        title = "Probe in " + where;
    }
}
`;
const DEV_SERVER = "Microsoft.AspNetCore.Components.WebAssembly.DevServer";
const WASM_SERVER = "Microsoft.AspNetCore.Components.WebAssembly.Server";
const WASM_CLIENT = "Microsoft.AspNetCore.Components.WebAssembly";

function writeStandalone(name: string, port: number): string {
  return writeProject(
    {
      [`${name}/${name}.csproj`]: project("Microsoft.NET.Sdk.BlazorWebAssembly", `${reference(WASM_CLIENT)}\n${reference(DEV_SERVER)}`),
      [`${name}/Program.cs`]: `using Microsoft.AspNetCore.Components.WebAssembly.Hosting;

var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<${name}.Probe>("#app");
await builder.Build().RunAsync();
`,
      [`${name}/Probe.razor`]: PROBE,
      [`${name}/wwwroot/index.html`]:
        '<!DOCTYPE html><html><head><base href="/" /></head><body><div id="app"></div><script src="_framework/blazor.webassembly.js"></script></body></html>',
      [`${name}/Properties/launchSettings.json`]: launchSettings(port),
    },
    `${name}/${name}.csproj`,
  );
}

function writeMixed(name: string, port: number, debuggable: boolean): string {
  return writeProject(
    {
      [`${name}/${name}.csproj`]: project(
        "Microsoft.NET.Sdk.Web",
        `    <ProjectReference Include="..\\${name}.Client\\${name}.Client.csproj" />\n${reference(WASM_SERVER)}`,
      ),
      [`${name}/Program.cs`]: `var builder = WebApplication.CreateBuilder(args);
builder.Services.AddRazorComponents().AddInteractiveWebAssemblyComponents();
var app = builder.Build();
${debuggable ? "app.UseWebAssemblyDebugging();" : ""}
app.UseAntiforgery();
app.MapStaticAssets();
app.MapRazorComponents<${name}.App>().AddInteractiveWebAssemblyRenderMode().AddAdditionalAssemblies(typeof(${name}.Client.Probe).Assembly);
app.Run();
`,
      [`${name}/App.razor`]: `@page "/"
@using static Microsoft.AspNetCore.Components.Web.RenderMode
<!DOCTYPE html>
<html><head><base href="/" /></head><body><${name}.Client.Probe @rendermode="InteractiveWebAssembly" /><script src="_framework/blazor.web.js"></script></body></html>
`,
      [`${name}/Properties/launchSettings.json`]: launchSettings(port),
      // As in the templates. Every line logged costs a stop under the debugger, and there are many here.
      [`${name}/appsettings.json`]: '{ "Logging": { "LogLevel": { "Default": "Information", "Microsoft.AspNetCore": "Warning" } } }',
      [`${name}.Client/${name}.Client.csproj`]: project("Microsoft.NET.Sdk.BlazorWebAssembly", reference(WASM_CLIENT)).replace(
        "<Nullable>",
        "<NoDefaultLaunchSettingsFile>true</NoDefaultLaunchSettingsFile>\n    <StaticWebAssetProjectMode>Default</StaticWebAssetProjectMode>\n    <Nullable>",
      ),
      [`${name}.Client/Program.cs`]:
        "using Microsoft.AspNetCore.Components.WebAssembly.Hosting;\n\nvar builder = WebAssemblyHostBuilder.CreateDefault(args);\nawait builder.Build().RunAsync();\n",
      [`${name}.Client/Probe.razor`]: PROBE,
    },
    `${name}/${name}.csproj`,
  );
}

interface Stop {
  type: string;
  file: string;
  line: string;
  value: string;
}

/** Records where the debuggers stop, reads `expression` there, and continues. */
function recordStops(expression: string): { stops: Stop[]; output: () => string; dispose: () => void } {
  const stops: Stop[] = [];
  let output = "";
  const record = async (session: vscode.DebugSession, threadId: number): Promise<void> => {
    const { stackFrames } = await session.customRequest("stackTrace", { threadId, startFrame: 0, levels: 1 });
    const [frame] = stackFrames;
    const { result } = await session.customRequest("evaluate", { expression, frameId: frame.id, context: "watch" });
    const document = await vscode.workspace.openTextDocument(frame.source.path);
    stops.push({ type: session.type, file: path.basename(frame.source.path), line: document.lineAt(frame.line - 1).text.trim(), value: result });
    await session.customRequest("continue", { threadId });
  };
  const tracker = vscode.debug.registerDebugAdapterTrackerFactory("*", {
    createDebugAdapterTracker: (session) => ({
      onDidSendMessage: (message: { event?: string; body?: { threadId: number; output?: string } }) => {
        if (message.event === "stopped" && message.body) {
          void record(session, message.body.threadId).catch((err: unknown) => (output += `\nstop: ${String(err)}`));
        } else if (message.event === "output") {
          output += message.body?.output ?? "";
        }
      },
    }),
  });
  return { stops, output: () => output, dispose: () => tracker.dispose() };
}

async function breakAt(file: string, needle: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument(file);
  const { line } = document.positionAt(document.getText().indexOf(needle));
  vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(document.uri, new vscode.Position(line, 0)))]);
}

/** The .NET debug proxies, which the project's server starts and which must end with it. */
const debugProxies = (): string[] =>
  process.platform === "win32"
    ? []
    : execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" })
        .split("\n")
        .filter((line) => line.includes("BrowserDebugHost"))
        .map((line) => line.trim().split(" ")[0]);

const STOP = { file: "Probe.razor", line: 'title = "Probe in " + where;' };
const inBrowser: Stop = { type: "pwa-chrome", ...STOP, value: "'browser'" };

// On slow cores a stop in the browser takes 10 s, but now and then over 80 s; at full speed 3 s.
const STOP_TIMEOUT_MS = 120_000;

browserTest("F5 on Blazor WebAssembly stops in the first page, again after a restart; closing ends it", [WASM_CLIENT, DEV_SERVER], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const recorded = recordStops("where");
  try {
    const before = new Set(debugProxies());
    const newProxies = (): string[] => debugProxies().filter((pid) => !before.has(pid));
    const projectPath = writeStandalone("ItBrowserWasm", port);
    await breakAt(path.join(path.dirname(projectPath), "Probe.razor"), "title = \"Probe");
    // The default mode, where nothing of this kind of project runs in a terminal.
    await pressF5(projectPath, "externalTerminal");
    await waitFor("the stop in the browser", STOP_TIMEOUT_MS, () => recorded.stops[0]).catch((err: unknown) => assert.fail(`${String(err)}\n${recorded.output().slice(-1500)}`));
    assert.deepEqual(recorded.stops[0], inBrowser);
    assert.match(recorded.output(), /Now listening on/);
    await restart(url);
    await waitFor("the stop after the restart", STOP_TIMEOUT_MS, () => recorded.stops[1]);
    assert.deepEqual(recorded.stops[1], inBrowser);
    await waitForPage(url);
    assert.ok(process.platform === "win32" || newProxies().length > 0);
    await windows("closePages");
    await waitForEnd(url);
    await waitFor("the debug proxy to end", 10_000, () => (newProxies().length === 0 ? true : undefined));
  } finally {
    recorded.dispose();
    await stopEverything();
  }
});

browserTest("F5 on a mixed Blazor app stops on the server and in the browser; stopping ends both", [WASM_CLIENT, WASM_SERVER], async () => {
  const port = await freePort();
  const recorded = recordStops("where");
  try {
    const projectPath = writeMixed("ItBrowserMixed", port, true);
    await breakAt(path.join(path.dirname(projectPath), "../ItBrowserMixed.Client/Probe.razor"), 'title = "Probe');
    assert.ok(await start(projectPath));
    await waitFor("both stops", 150_000, () => (recorded.stops.length >= 2 ? true : undefined)).catch((err: unknown) =>
      assert.fail(`${String(err)}\n${JSON.stringify(recorded.stops)}\n${recorded.output().slice(-1500)}`),
    );
    assert.deepEqual(recorded.stops, [{ type: DEBUG_TYPE, ...STOP, value: '"server"' }, inBrowser]);
    await vscode.debug.stopDebugging([...programs].find((session) => session.type === DEBUG_TYPE));
    await waitForEnd(`http://localhost:${port}`);
  } finally {
    recorded.dispose();
    await stopEverything();
  }
});

browserTest("without the .NET debug proxy the browser opens all the same", [WASM_CLIENT, WASM_SERVER], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  try {
    assert.ok(await start(writeMixed("ItBrowserNoProxy", port, false)));
    await waitForPage(url);
    assert.deepEqual([...programs].map((session) => session.type), [DEBUG_TYPE]);
  } finally {
    await stopEverything();
  }
});

// In a dev container the browser is on the user's computer, reached through VS Code's companion
// extension. Here both are the same machine, but the way is the same.
browserTest("through the companion of a remote window: breakpoints, restart and closing", [WASM_CLIENT, DEV_SERVER], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const recorded = recordStops("where");
  process.env.CSE_BROWSER_COMPANION = "1";
  try {
    const projectPath = writeStandalone("ItBrowserRemote", port);
    await breakAt(path.join(path.dirname(projectPath), "Probe.razor"), 'title = "Probe');
    assert.ok(await start(projectPath));
    await waitFor("the stop in the browser", STOP_TIMEOUT_MS, () => recorded.stops[0]);
    assert.deepEqual(recorded.stops[0], inBrowser);
    await restart(url);
    await waitFor("the stop after the restart", STOP_TIMEOUT_MS, () => recorded.stops[1]);
    await windows("closePages");
    await waitForEnd(url);
  } finally {
    delete process.env.CSE_BROWSER_COMPANION;
    recorded.dispose();
    await stopEverything();
  }
});

browserTest("with closeEndsDebugging off, closing the browser leaves both debug sessions' program running", [WASM_CLIENT, DEV_SERVER], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const browser = vscode.workspace.getConfiguration("csharpSolutionExplorer.browser");
  try {
    await browser.update("closeEndsDebugging", false, vscode.ConfigurationTarget.Global);
    assert.ok(await start(writeStandalone("ItBrowserKeep", port)));
    await waitForPage(url);
    await windows("closePages");
    await waitFor("the browser to be gone", 15_000, async () => ((await windows()).windows === 0 ? true : undefined));
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    assert.ok([...programs].some((session) => session.type === DEBUG_TYPE), "the program was ended");
    assert.ok(await answers(url));
    await vscode.debug.stopDebugging();
    await waitForEnd(url);
  } finally {
    await browser.update("closeEndsDebugging", undefined, vscode.ConfigurationTarget.Global);
    await stopEverything();
  }
});

/** Answers the extension's warnings with `answer` and returns them. */
function answerWarnings(answer: string | undefined): { warnings: string[]; dispose: () => void } {
  const window = vscode.window as { showWarningMessage: unknown };
  const original = window.showWarningMessage;
  const warnings: string[] = [];
  window.showWarningMessage = (message: string) => {
    warnings.push(message);
    return Promise.resolve(answer);
  };
  return { warnings, dispose: () => (window.showWarningMessage = original) };
}

/** Another program that already answers at `port`. */
async function occupy(port: number): Promise<{ close: () => void }> {
  const other = createServer((_, response) => response.end("another program"));
  await new Promise<void>((resolve) => other.listen(port, "127.0.0.1", resolve));
  return other;
}

browserTest("an address already in use is reported before the program starts", [], async () => {
  const port = await freePort();
  const other = await occupy(port);
  const answered = answerWarnings(undefined);
  try {
    assert.ok(!(await start(writeWebProject("ItBrowserTaken", port))));
    assert.equal(answered.warnings.length, 1);
    assert.match(answered.warnings[0], new RegExp(`^http://localhost:${port} is already in use`));
    assert.equal(programs.size, 0);
    assert.equal(logged("opening", `http://localhost:${port}`), 0);
  } finally {
    answered.dispose();
    other.close();
    await stopEverything();
  }
});

browserTest("Start Anyway opens the browser where the program says it is", [], async () => {
  const [port, own] = [await freePort(), await freePort()];
  const other = await occupy(port);
  const answered = answerWarnings("Start Anyway");
  try {
    const projectPath = writeWebProject("ItBrowserAnyway", port);
    const program = path.join(path.dirname(projectPath), "Program.cs");
    // Slow, as on a busy machine: the other program's page must not be opened meanwhile.
    writeFileSync(program, readFileSync(program, "utf8").replace("app.Run()", `Thread.Sleep(7000); app.Run("http://localhost:${own}")`));
    assert.ok(await start(projectPath));
    await waitForPage(`http://localhost:${own}/hello`);
    assert.equal(answered.warnings.length, 1);
  } finally {
    answered.dispose();
    other.close();
    await stopEverything();
  }
});

browserTest("a project from launch.json restarts again and again without asking about its address", [], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}/hello`;
  const folder = vscode.workspace.workspaceFolders?.[0];
  const launchJson = path.join(folder?.uri.fsPath ?? "", ".vscode", "launch.json");
  const answered = answerWarnings(undefined);
  const write = (extra: object): void => {
    const entry = { type: DEBUG_TYPE, request: "launch", name: "It launch.json", project: "${workspaceFolder}/src/ItBrowserJson/ItBrowserJson.csproj", ...extra };
    writeFileSync(launchJson, JSON.stringify({ version: "0.2.0", configurations: [entry] }));
  };
  const settings = (): string => JSON.stringify(vscode.workspace.getConfiguration("launch", folder?.uri).get("configurations"));
  try {
    writeWebProject("ItBrowserJson", port);
    mkdirSync(path.dirname(launchJson), { recursive: true });
    write({});
    await waitFor("launch.json to be read", 15_000, () => (settings().includes("It launch.json") ? true : undefined));
    assert.ok(await vscode.debug.startDebugging(folder, "It launch.json"));
    await waitForPage(url);
    for (const times of [1, 2, 3]) {
      await restart(url, times);
    }
    // VS Code resolves a changed entry while the program still runs; the restart must use it.
    write({ env: { CHANGED: "yes" } });
    await waitFor("the change to be read", 15_000, () => (settings().includes("CHANGED") ? true : undefined));
    await restart(url, 4);
    const [session] = programs;
    assert.equal((session.configuration.env as Record<string, string>).CHANGED, "yes");
    assert.deepEqual(answered.warnings, []);
  } finally {
    answered.dispose();
    await stopEverything();
    rmSync(launchJson, { force: true });
  }
});

for (const console of ["internalConsole", "integratedTerminal"]) {
  browserTest(`a restart keeps the session's project when the startup project has changed (${console})`, [], async () => {
    const port = await freePort();
    const url = `http://localhost:${port}/hello`;
    const name = `ItBrowserFirst${console}`;
    try {
      await pressF5(writeWebProject(name, port), console);
      await waitForPage(url);
      const other = writeWebProject(`ItBrowserSecond${console}`, await freePort());
      await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", other);
      await restart(url);
      assert.ok([...programs].every((session) => path.basename(session.configuration.project as string) === `${name}.csproj`));
    } finally {
      await stopEverything();
    }
  });
}

browserTest("a browser without a profile of ours is started but never ended", [], async () => {
  if (process.platform === "win32") {
    console.log("    skipped: the stand-in for the browser is a shell script");
    return;
  }
  const port = await freePort();
  const config = vscode.workspace.getConfiguration("csharpSolutionExplorer.browser");
  const script = path.join(process.env.CSE_IT_WORKSPACE ?? "", "arc.sh");
  const pidFile = `${script}.pid`;
  writeFileSync(script, `#!/bin/sh\necho $$ $1 > "${pidFile}.new" && mv "${pidFile}.new" "${pidFile}"\nexec sleep 120\n`, { mode: 0o755 });
  let pid: number | undefined;
  try {
    await config.update("custom", [{ name: "Everyday", path: script, family: "other" }], vscode.ConfigurationTarget.Global);
    await config.update("default", "custom:Everyday", vscode.ConfigurationTarget.Global);
    assert.ok(await start(writeWebProject("ItBrowserEveryday", port), true));
    const [id, url] = await waitFor("the browser to start", 60_000, () => (existsSync(pidFile) ? readFileSync(pidFile, "utf8").trim().split(" ") : undefined));
    pid = Number(id);
    assert.equal(url, `http://localhost:${port}/hello`);
    await vscode.debug.stopDebugging();
    await waitForEnd(`http://localhost:${port}`);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    assert.doesNotThrow(() => process.kill(Number(id), 0), "Stop ended the user's browser");
  } finally {
    await config.update("custom", undefined, vscode.ConfigurationTarget.Global);
    await config.update("default", undefined, vscode.ConfigurationTarget.Global);
    if (pid !== undefined) {
      process.kill(pid);
    }
    await stopEverything();
  }
});

browserTest("C# breakpoints in the browser work over https", [WASM_CLIENT, WASM_SERVER], async () => {
  const port = await freePort();
  const recorded = recordStops("where");
  const headless = process.env.CSE_BROWSER_ARGS;
  try {
    const projectPath = writeMixed("ItBrowserHttps", port, true);
    const folder = path.dirname(projectPath);
    // The program makes its own certificate; the development one would be installed on this machine.
    const program = path.join(folder, "Program.cs");
    writeFileSync(
      program,
      readFileSync(program, "utf8").replace(
        "var app = builder.Build();",
        `using var key = System.Security.Cryptography.RSA.Create(2048);
var request = new System.Security.Cryptography.X509Certificates.CertificateRequest(
    "CN=localhost", key, System.Security.Cryptography.HashAlgorithmName.SHA256, System.Security.Cryptography.RSASignaturePadding.Pkcs1);
var certificate = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
if (OperatingSystem.IsWindows())
{
    // Windows cannot serve with a key that only exists in memory.
    certificate = System.Security.Cryptography.X509Certificates.X509CertificateLoader.LoadPkcs12(
        certificate.Export(System.Security.Cryptography.X509Certificates.X509ContentType.Pfx), null);
}
builder.WebHost.ConfigureKestrel(o => o.ConfigureHttpsDefaults(h => h.ServerCertificate = certificate));
var app = builder.Build();`,
      ),
    );
    const settings = JSON.parse(launchSettings(port)) as { profiles: { http: { applicationUrl: string } } };
    settings.profiles.http.applicationUrl = `https://localhost:${port}`;
    writeFileSync(path.join(folder, "Properties", "launchSettings.json"), JSON.stringify(settings));
    // In place of trusting the certificate, which would change this machine.
    process.env.CSE_BROWSER_ARGS = `${headless ?? ""} --ignore-certificate-errors`;
    await breakAt(path.join(folder, "../ItBrowserHttps.Client/Probe.razor"), 'title = "Probe');
    assert.ok(await start(projectPath));
    await waitFor("the stop in the browser", STOP_TIMEOUT_MS, () => recorded.stops.find((stop) => stop.type === "pwa-chrome")).catch(
      (err: unknown) => assert.fail(`${String(err)}\n${recorded.output().slice(-1500)}`),
    );
  } finally {
    process.env.CSE_BROWSER_ARGS = headless;
    recorded.dispose();
    await stopEverything();
  }
});

browserTest("Ctrl+F5 on Blazor WebAssembly opens the browser without a debugger", [WASM_CLIENT, DEV_SERVER], async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const recorded = recordStops("where");
  try {
    const projectPath = writeStandalone("ItBrowserWasmRun", port);
    await breakAt(path.join(path.dirname(projectPath), "Probe.razor"), 'title = "Probe');
    assert.ok(await start(projectPath, true));
    await waitForPage(url);
    assert.deepEqual([...programs].map((session) => session.type), [DEBUG_TYPE]);
    await windows("closePages");
    await waitForEnd(url);
    assert.deepEqual(recorded.stops, []);
  } finally {
    recorded.dispose();
    await stopEverything();
  }
});

browserTest("F5 on a server that fails at its start opens no browser", [], async () => {
  const port = await freePort();
  const projectPath = writeWebProject("ItBrowserCrash", port);
  writeFileSync(path.join(path.dirname(projectPath), "Program.cs"), 'Console.Error.WriteLine("no database");\nreturn 3;\n');
  const ended = new Promise<void>((resolve) => {
    const listener = vscode.debug.onDidTerminateDebugSession(() => {
      listener.dispose();
      resolve();
    });
  });
  try {
    assert.ok(await start(projectPath, true));
    await ended;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    assert.deepEqual(await windows(), { windows: 0, urls: [] });
    assert.equal(logged("opening", `http://localhost:${port}`), 0);
  } finally {
    await stopEverything();
  }
});

browserTest("through the companion, a second program does not wait for the browser of the first", [], async () => {
  const [first, second] = [await freePort(), await freePort()];
  const answered = answerWarnings(undefined);
  const env = vscode.env as { openExternal: unknown };
  const original = env.openExternal;
  const opened: string[] = [];
  const stand = (uri: vscode.Uri): Promise<boolean> => Promise.resolve(opened.push(uri.toString(true)) > 0);
  env.openExternal = stand;
  process.env.CSE_BROWSER_COMPANION = "1";
  try {
    // Otherwise the test would open the user's own browser.
    assert.equal(env.openExternal, stand);
    assert.ok(await start(writeWebProject("ItBrowserRemoteFirst", first), true));
    await waitForPage(`http://localhost:${first}/hello`);
    assert.ok(await start(writeWebProject("ItBrowserRemoteSecond", second), true));
    await waitFor("the default browser", 30_000, () => (opened.length > 0 ? true : undefined));
    assert.deepEqual(opened, [`http://localhost:${second}/hello`]);
    assert.match(answered.warnings.join(), /only one at a time/);
    assert.equal(programs.size, 2, "both programs keep running");
  } finally {
    delete process.env.CSE_BROWSER_COMPANION;
    env.openExternal = original;
    answered.dispose();
    await stopEverything();
  }
});

browserTest("a program that never answers is explained once, and the browser stays closed", [], async () => {
  const port = await freePort();
  const window = vscode.window as { showInformationMessage: unknown };
  const original = window.showInformationMessage;
  const messages: string[] = [];
  window.showInformationMessage = (message: string) => Promise.resolve(void messages.push(message));
  try {
    const projectPath = writeWebProject("ItBrowserSilent", port);
    writeFileSync(path.join(path.dirname(projectPath), "Program.cs"), "Thread.Sleep(Timeout.Infinite);\n");
    assert.ok(await start(projectPath, true));
    const hint = await waitFor("the hint", 45_000, () => messages.find((message) => message.includes("ItBrowserSilent")));
    assert.match(hint, new RegExp(`nothing answers at http://localhost:${port} yet.*applicationUrl`));
    assert.equal(programs.size, 1);
    assert.equal(logged("opening", `http://localhost:${port}`), 0);
  } finally {
    window.showInformationMessage = original;
    await stopEverything();
  }
});
