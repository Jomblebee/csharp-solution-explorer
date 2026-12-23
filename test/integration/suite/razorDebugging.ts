import * as assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { test, waitFor } from "./harness";
import { writeFileSync } from "../../shared/lockedFiles";

const FILES: Record<string, string> = {
  "ItRazor.csproj": `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
`,
  "Program.cs": `var builder = WebApplication.CreateBuilder(args);
builder.Services.AddRazorComponents();
builder.Services.AddRazorPages();
var app = builder.Build();
app.UseAntiforgery();
app.MapRazorPages();
app.MapRazorComponents<ItRazor.Probe>();
app.Run();
`,
  "Probe.razor": `@page "/"
@using Microsoft.AspNetCore.Components.Web

<h1>@title</h1>
@foreach (var number in numbers)
{
    <p>@Format(number)</p>
}

@code {
    private readonly int[] numbers = [1, 2];
    private string title = "";

    protected override void OnInitialized()
    {
        var count = numbers.Length;
        title = "Probe " + count;
    }

    private static string Format(int number) => number.ToString("00");
}
`,
  "Pages/Plain.cshtml": `@page
@{
    var word = "cshtml";
    var length = word.Length;
}
<p>@word</p>
`,
};

interface Message {
  type?: string;
  event?: string;
  command?: string;
  body?: { reason?: string; threadId?: number; output?: string; breakpoints?: unknown };
}

test("F5 stops at breakpoints in .razor and .cshtml files", 300_000, async () => {
  const dir = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src", "ItRazor");
  for (const [name, text] of Object.entries(FILES)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  const port = 5600 + Math.floor(Math.random() * 300);
  let output = "";
  let stops = 0;
  let expected = 0;
  let last: Message["body"];
  const seen: string[] = [];
  const tracker = vscode.debug.registerDebugAdapterTrackerFactory("csharp-netcoredbg", {
    createDebugAdapterTracker: () => ({
      onDidSendMessage: (message: Message) => {
        if (message.event === "output") {
          output += message.body?.output ?? "";
        } else if (message.event === "stopped") {
          stops++;
          last = message.body;
        }
      },
    }),
  });
  // Through the API: the editor's own command does nothing in a window without the focus.
  const toggle = async (name: string, needle: string): Promise<void> => {
    const document = await vscode.workspace.openTextDocument(path.join(dir, name));
    const line = document.positionAt(document.getText().indexOf(needle)).line;
    vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(document.uri, new vscode.Position(line, 0)))]);
  };
  const stopAt = async (name: string, line: string, watch: string, value: string): Promise<void> => {
    // Counted here, not from `stops`: the next stop can arrive before the answer to `continue`.
    const wanted = ++expected;
    await waitFor(`stop ${wanted}`, 60_000, () => (stops >= wanted ? true : undefined)).catch((e: unknown) => assert.fail(`${String(e)}\n${output.slice(-800)}`));
    const session = vscode.debug.activeDebugSession;
    assert.ok(session);
    const { stackFrames } = await session.customRequest("stackTrace", { threadId: last?.threadId, startFrame: 0, levels: 1 });
    const [frame] = stackFrames;
    const text = (await vscode.workspace.openTextDocument(frame.source.path)).lineAt(frame.line - 1).text.trim();
    const result = await session.customRequest("evaluate", { expression: watch, frameId: frame.id, context: "watch" });
    seen.push(`${path.basename(frame.source.path)}:${frame.line} ${text} | ${watch}=${result.result}`);
    assert.equal(path.basename(frame.source.path), name);
    assert.ok(text.includes(line), `stopped at "${text}"`);
    assert.equal(result.result, value);
  };
  const next = async (): Promise<void> => {
    await vscode.debug.activeDebugSession?.customRequest("continue", { threadId: last?.threadId });
  };
  try {
    await toggle("Probe.razor", "title = \"Probe");
    await toggle("Probe.razor", "@Format(number)<");
    await toggle("Pages/Plain.cshtml", "var length");
    assert.ok(
      await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: "csharp-netcoredbg", request: "launch", name: "Integration: ItRazor", project: path.join(dir, "ItRazor.csproj"),
        env: { ASPNETCORE_URLS: `http://localhost:${port}` },
      }),
    );
    await waitFor("the app to listen", 200_000, () => (/Now listening on/.test(output) ? true : undefined)).catch((e: unknown) => assert.fail(`${String(e)}\n${output.slice(-800)}`));
    const component = fetch(`http://localhost:${port}/`).then((r) => r.text());
    await stopAt("Probe.razor", "title =", "count", "2");
    await next();
    await stopAt("Probe.razor", "@Format(number)", "number", "1");
    await next();
    await stopAt("Probe.razor", "@Format(number)", "number", "2");
    await next();
    assert.match(await component, /Probe 2/);
    const page = fetch(`http://localhost:${port}/Plain`).then((r) => r.text());
    await stopAt("Plain.cshtml", "var length", "word", '"cshtml"');
    await next();
    assert.match(await page, /<p>cshtml<\/p>/);
  } finally {
    console.log(`Razor stops:\n${seen.join("\n")}`);
    tracker.dispose();
    vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
    await vscode.debug.stopDebugging();
  }
});
