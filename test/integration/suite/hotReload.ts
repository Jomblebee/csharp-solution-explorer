import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as path from "node:path";
import * as vscode from "vscode";
import { writeFileSync } from "../../shared/lockedFiles";
import { answers, browserTest, freePort, launchSettings, logged, project, waitForPage, windows, writeProject } from "./browserLaunch";
import { test, waitFor } from "./harness";

// "Run with Hot Reload": `dotnet watch` in a terminal, with the browser of F5.

const text = (value: string, implementing = ""): string =>
  `class Text${implementing} { public static string Value() => "${value}"; }\n`;

/**
 * The page tells the server what it shows, since the tests cannot look into the browser. It does so once it is
 * connected to `dotnet watch`: a change before that does not reach it.
 */
const PAGE = `<html><body><h1>{{Text.Value()}}</h1><script>
const note = (what) => fetch("/note/" + encodeURIComponent(what));
note("loaded in " + navigator.userAgent.split(" ").find((part) => part.includes("Chrome/")));
for (const event of ["error", "unhandledrejection"]) addEventListener(event, (e) => note(event + " " + (e.message ?? e.reason)));
setTimeout(async () => {
  const scripts = [...document.scripts].map((one) => one.getAttribute("src")).filter(Boolean);
  const loads = performance.getEntriesByType("resource").filter((one) => one.name.includes(".js")).map((one) => one.responseStatus + " after " + Math.round(one.responseEnd));
  note("scripts " + scripts + "; answers " + loads + "; started " + Object.hasOwn(window, "_dotnet_watch_ws_injected") + "; crypto " + !!crypto.subtle + "; " + document.visibilityState);
}, 3000);
const Socket = WebSocket;
WebSocket = class extends Socket {
  constructor(...args) {
    super(...args);
    note("connecting to " + args[0]);
    this.addEventListener("open", () => fetch("/show/" + document.querySelector("h1").textContent));
    for (const event of ["error", "close"]) this.addEventListener(event, (e) => note(event + " " + (e.code ?? "")));
  }
};
</script></body></html>`;

function writeWebProject(name: string, port: number, launchBrowser: boolean): string {
  return writeProject(
    {
      [`${name}/${name}.csproj`]: project("Microsoft.NET.Sdk.Web", ""),
      [`${name}/Program.cs`]: `var app = WebApplication.CreateBuilder(args).Build();
var shown = "";
app.MapGet("/hello", () => Results.Content($$"""
${PAGE}
""", "text/html"));
app.MapGet("/show/{what}", (string what) => shown = what);
var notes = new System.Collections.Concurrent.ConcurrentQueue<string>();
app.MapGet("/note/{what}", (string what) => notes.Enqueue($"{DateTime.Now:mm:ss.fff} {what}"));
app.MapGet("/notes", () => string.Join("; ", notes));
app.MapGet("/state", () => $"{Environment.ProcessId} {Text.Value()} {shown}");
app.Run();
`,
      [`${name}/Text.cs`]: text("one"),
      [`${name}/Properties/launchSettings.json`]: launchSettings(port, "hello", launchBrowser),
    },
    `${name}/${name}.csproj`,
  );
}

const terminals = (name: string): vscode.Terminal[] => vscode.window.terminals.filter((one) => one.name === `Hot Reload: ${name}`);

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Waits until the program answers with `value`, and until the page shows it when there is one; returns the process id. */
async function waitForText(url: string, value: string, withPage: boolean): Promise<number> {
  const states: string[] = [];
  try {
    return await waitFor(`the program to say ${value}`, 120_000, async () => {
      const state = await (await fetch(`${url}/state`)).text();
      if (state !== states.at(-1)) {
        states.push(state);
      }
      const [pid, said, shown] = state.split(" ");
      return said === value && (!withPage || shown === value) ? Number(pid) : undefined;
    });
  } catch (err) {
    const notes = await fetch(`${url}/notes`).then((answer) => answer.text(), String);
    const page = await fetch(`${url}/hello`, { headers: { accept: "text/html" } }).then((answer) => answer.text(), String);
    throw new Error(`${String(err)}\nThe program said: ${states.join(" | ")}\nThe page: ${notes}\nIts end: ${page.slice(-120)}`, { cause: err });
  }
}

async function runWithHotReload(projectPath: string): Promise<void> {
  await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", projectPath);
  await vscode.commands.executeCommand("csharpSolutionExplorer.runWithHotReload");
}

/** The program, `dotnet watch`, the terminal and the browser: all gone. */
async function waitForEnd(name: string, url: string, pids: number[]): Promise<void> {
  await waitFor("every process to end", 30_000, () => (pids.some(alive) ? undefined : true));
  await waitFor("the terminal to close", 10_000, () => (terminals(name).length === 0 ? true : undefined));
  assert.equal(await answers(url), false);
  await waitFor("the browser to close", 10_000, async () => ((await windows()).windows === 0 ? true : undefined));
}

async function cleanUp(name: string): Promise<void> {
  await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", undefined);
  terminals(name).forEach((terminal) => terminal.dispose());
}

/** What `dotnet watch` says about its start when asked for every detail. */
async function watchLog(projectPath: string): Promise<string> {
  const env = { ...process.env, DOTNET_CLI_CONTEXT_VERBOSE: "true", DOTNET_WATCH_BROWSER_PATH: "true" };
  const watch = spawn("dotnet", ["watch", "--non-interactive", "--project", projectPath, "run"], { env });
  let output = "";
  for (const stream of [watch.stdout, watch.stderr]) {
    stream.on("data", (chunk: Buffer) => (output += chunk.toString()));
  }
  await new Promise((resolve) => setTimeout(resolve, 25_000));
  watch.kill();
  const variables = Object.keys(process.env).filter((one) => /^(DOTNET|ASPNET|MSBUILD)/i.test(one));
  return `Variables: ${variables.map((one) => `${one}=${process.env[one]}`).join(" ")}\n${output.slice(0, 12_000)}`;
}

browserTest("Hot Reload changes the running program and the open page; closing the browser ends both", [], async () => {
  const name = "ItHotReloadPage";
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const projectPath = writeWebProject(name, port, true);
  const source = path.join(path.dirname(projectPath), "Text.cs");
  try {
    await runWithHotReload(projectPath);
    await waitForPage(`${url}/hello`);
    const pid = await waitForText(url, "one", true);

    writeFileSync(source, text("two"));
    assert.equal(await waitForText(url, "two", true), pid, "the program was restarted");

    // A second start shows the running one.
    await vscode.commands.executeCommand("csharpSolutionExplorer.runWithHotReload");
    assert.equal(terminals(name).length, 1);
    assert.equal(await waitForText(url, "two", true), pid);

    // A new interface cannot be applied, so the program restarts; the page comes back by itself.
    writeFileSync(source, `interface IText { }\n${text("three", " : IText")}`);
    const restarted = await waitForText(url, "three", true);
    assert.notEqual(restarted, pid, "the change was applied without a restart");
    assert.equal(logged("opening", `${url}/hello`), 1, "the browser was opened again");

    const watch = await terminals(name)[0].processId;
    await windows("closePages");
    await waitForEnd(name, url, [watch!, restarted]);
  } catch (err) {
    await cleanUp(name);
    throw new Error(`${String(err)}\n${await watchLog(projectPath)}`, { cause: err });
  } finally {
    await cleanUp(name);
  }
});

test("Hot Reload opens no browser the profile does not ask for; Restart and closing the terminal end the program", 300_000, async () => {
  const name = "ItHotReloadTerminal";
  const port = await freePort();
  const url = `http://localhost:${port}`;
  try {
    await runWithHotReload(writeWebProject(name, port, false));
    const first = await waitForText(url, "one", false);
    assert.equal(logged("opening", `${url}/hello`), 0);

    // A second start asks; the answer is Restart.
    const window = vscode.window as { showInformationMessage: unknown };
    const original = window.showInformationMessage;
    window.showInformationMessage = () => Promise.resolve("Restart");
    try {
      await vscode.commands.executeCommand("csharpSolutionExplorer.runWithHotReload");
      await waitFor("the first program to end", 30_000, () => (alive(first) ? undefined : true));
    } finally {
      window.showInformationMessage = original;
    }
    const pid = await waitForText(url, "one", false);
    assert.equal(terminals(name).length, 1);
    const [terminal] = terminals(name);
    const watch = await terminal.processId;
    terminal.dispose();
    await waitForEnd(name, url, [watch!, pid]);
  } finally {
    await cleanUp(name);
  }
});
