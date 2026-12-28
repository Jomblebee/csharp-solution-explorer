// What the extension adds to netcoredbg: logpoints, hit counts, readable values and `.Length`.
import * as assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { writeFileSync } from "../../shared/lockedFiles";
import { test, waitFor } from "./harness";

const PROGRAM = `using System.Diagnostics;

while (!Debugger.IsAttached) Thread.Sleep(50);
Thread.Sleep(2000);
var numbers = new List<int> { 10, 20, 30 };
var ages = new Dictionary<string, int> { ["Ada"] = 36, ["gone"] = 1, ["Bob"] = 5 };
ages.Remove("gone");
var big = Enumerable.Range(0, 250).ToList();
var holder = new Holder();
var day = new DateTime(2024, 2, 3, 4, 5, 6);
for (var i = 0; i < 6; i++)
{
    Work(i); // call
    Console.WriteLine(i); // fourth
}
Console.WriteLine(numbers.Count + ages.Count + big.Count + holder.Name + day); // values
var threads = Enumerable.Range(0, 4).Select(_ => new Thread(() => { for (var k = 0; k < 5; k++) Shared(k); })).ToList();
threads.ForEach(thread => thread.Start());
threads.ForEach(thread => thread.Join());
Console.WriteLine("done"); // done

static void Work(int i)
{
    var name = "n" + i;
    Console.WriteLine(name); // logpoint
}

static void Shared(int k)
{
    Console.WriteLine(k); // shared
}

class Holder
{
    public static int Calls;
    public string Name = "Ada";
    public int Counted { get { Calls++; return Calls; } }
}
`;

interface Variable {
  name: string;
  value: string;
  variablesReference: number;
  indexedVariables?: number;
}

for (const f5Console of ["internalConsole", "integratedTerminal"]) {
  test(`Logpoints, hit counts and readable values while debugging (${f5Console})`, 300_000, async () => {
    const name = `ItValues${f5Console === "internalConsole" ? "Console" : "Terminal"}`;
    const dir = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src", name);
    const [project, source] = [`${name}.csproj`, "Program.cs"].map((file) => path.join(dir, file));
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      project,
      '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n' +
        "    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n",
    );
    writeFileSync(source, PROGRAM);
    const lineOf = (marker: string): number => PROGRAM.split("\n").findIndex((line) => line.endsWith(`// ${marker}`));
    const breakpoint = (marker: string, hitCondition?: string, logMessage?: string): vscode.SourceBreakpoint =>
      new vscode.SourceBreakpoint(
        new vscode.Location(vscode.Uri.file(source), new vscode.Position(lineOf(marker), 0)),
        true,
        undefined,
        hitCondition,
        logMessage,
      );

    let logged: string[] = [];
    let stops: { reason: string; threadId: number }[] = [];
    let session: vscode.DebugSession | undefined;
    let ended = false;
    const disposables = [
      vscode.debug.registerDebugAdapterTrackerFactory("csharp-netcoredbg", {
        createDebugAdapterTracker: () => ({
          onDidSendMessage: (message: { event?: string; body?: { category?: string; output?: string; source?: object; reason: string; threadId: number } }) => {
            if (message.event === "output" && message.body?.category === "console" && message.body.source) {
              logged.push(message.body.output?.trim() ?? "");
            } else if (message.event === "stopped" && message.body) {
              stops.push(message.body);
            }
          },
        }),
      }),
      vscode.debug.onDidStartDebugSession((started) => (session = started)),
      vscode.debug.onDidTerminateDebugSession(() => (ended = true)),
    ];
    const config = vscode.workspace.getConfiguration("csharpSolutionExplorer.debug");

    /** Waits for the next stop, and returns its reason, line marker and frame. */
    const nextStop = async (what: string): Promise<{ reason: string; line: number; frameId: number; threadId: number }> => {
      const { reason, threadId } = await waitFor(what, 120_000, () => stops.shift());
      const { stackFrames } = await active().customRequest("stackTrace", { threadId });
      return { reason, threadId, line: stackFrames[0].line - 1, frameId: stackFrames[0].id };
    };
    const active = (): vscode.DebugSession => {
      assert.ok(session, "no debug session");
      return session;
    };
    const go = async (command: string, threadId: number): Promise<void> => void (await active().customRequest(command, { threadId }));

    try {
      const invalid = breakpoint("done", "often");
      vscode.debug.addBreakpoints([breakpoint("logpoint", undefined, "\\{{i}\\} {name} {name.Length}"), breakpoint("fourth", "4"), invalid]);
      await config.update("f5Console", f5Console, vscode.ConfigurationTarget.Workspace);
      await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", project);
      await vscode.commands.executeCommand("csharpSolutionExplorer.debug.start");

      let stop = await nextStop("the fourth hit");
      assert.deepEqual([stop.reason, stop.line], ["breakpoint", lineOf("fourth")]);
      assert.deepEqual(logged, ["{0} n0 2", "{1} n1 2", "{2} n2 2", "{3} n3 2"]);
      assert.equal((await active().customRequest("evaluate", { expression: "i", frameId: stop.frameId })).result, "3");
      const refused = (await active().getDebugProtocolBreakpoint(invalid)) as { verified?: boolean; message?: string } | undefined;
      assert.equal(refused?.verified, false);
      assert.match(refused?.message ?? "", /'often' is not a hit count/);

      logged = [];
      for (let steps = 0; stop.line !== lineOf("call") && steps < 10; steps++) {
        await go("next", stop.threadId);
        stop = await nextStop("a step to the call");
      }
      await go("next", stop.threadId);
      stop = await nextStop("the step over the call with a logpoint in it");
      assert.deepEqual([stop.reason, stop.line, logged], ["step", lineOf("fourth"), ["{4} n4 2"]]);

      const values = breakpoint("values");
      vscode.debug.addBreakpoints([values]);
      await waitFor("the added breakpoint", 10_000, async () => ((await active().getDebugProtocolBreakpoint(values)) ? true : undefined));
      await go("continue", stop.threadId);
      stop = await nextStop("the line with the values");
      assert.equal(stop.line, lineOf("values"));

      const children = async (variablesReference: number, page = {}): Promise<Variable[]> =>
        (await active().customRequest("variables", { variablesReference, ...page })).variables;
      const { scopes } = await active().customRequest("scopes", { frameId: stop.frameId });
      const locals = new Map((await children(scopes[0].variablesReference)).map((variable) => [variable.name, variable]));
      const local = (variable: string): Variable => {
        const found = locals.get(variable);
        assert.ok(found, `no local ${variable}`);
        return found;
      };
      const items = async (variable: string): Promise<string[]> =>
        (await children(local(variable).variablesReference)).map((item) => `${item.name}=${item.value}`);
      assert.equal(local("numbers").value, "Count = 3");
      assert.deepEqual(await items("numbers"), ["[0]=10", "[1]=20", "[2]=30", "Raw View="]);
      assert.deepEqual(await items("ages"), ['["Ada"]=36', '["Bob"]=5', "Raw View="]);
      assert.equal(local("day").value, "2024-02-03 04:05:06");
      assert.equal(local("big").indexedVariables, 250);
      const page = await children(local("big").variablesReference, { filter: "indexed", start: 100, count: 100 });
      assert.deepEqual([page.length, page[0].name, page[0].value], [100, "[100]", "100"]);
      const raw = (await children(local("numbers").variablesReference)).at(-1) as Variable;
      assert.ok((await children(raw.variablesReference)).some((field) => field.name === "_items"));

      const evaluate = async (expression: string, context: string): Promise<string> =>
        (await active().customRequest("evaluate", { expression, frameId: stop.frameId, context })).result;
      await active().customRequest("setVariable", { variablesReference: local("numbers").variablesReference, name: "[1]", value: "21" });
      assert.equal(await evaluate("numbers[1]", "watch"), "21");
      assert.equal(await evaluate("holder.Name.Length", "watch"), "3");
      assert.equal(await evaluate("holder.Name.Length", "hover"), "3");
      assert.equal(await evaluate("numbers.Count", "hover"), "3");
      await assert.rejects(evaluate("numbers.Clear()", "hover"));
      assert.equal(await evaluate("numbers.Count", "repl"), "3");
      assert.equal(await evaluate("Holder.Calls", "watch"), "0", "a property of the program was run");

      logged = [];
      const shared = breakpoint("shared", undefined, "shared {k}");
      vscode.debug.addBreakpoints([shared]);
      await waitFor("the added logpoint", 10_000, async () => ((await active().getDebugProtocolBreakpoint(shared)) ? true : undefined));
      await go("continue", stop.threadId);
      await waitFor("the program to end", 60_000, () => (ended ? true : undefined));
      assert.deepEqual(stops, []);
      assert.deepEqual([...logged].sort(), [0, 1, 2, 3, 4].flatMap((k) => Array<string>(4).fill(`shared ${k}`)));
    } finally {
      vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
      await vscode.debug.stopDebugging();
      await waitFor("the clean-up", 30_000, () => (ended || !session ? true : undefined)).catch(() => undefined);
      disposables.forEach((disposable) => void disposable.dispose());
      await config.update("f5Console", undefined, vscode.ConfigurationTarget.Workspace);
      await vscode.commands.executeCommand("csharpSolutionExplorer.internal.setStartupProject", undefined);
    }
  });
}
