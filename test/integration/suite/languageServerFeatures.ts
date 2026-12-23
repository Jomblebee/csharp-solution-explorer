// The language server features beyond completion and diagnostics: inlay hints, CodeLens, call and
// type hierarchy, semantic highlighting and source-generated files. The server does the work; these
// tests check that it reaches VS Code's providers and that our settings reach the server.

import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as vscode from "vscode";
import { test, waitFor } from "./harness";
import { openFile, withScratchFile } from "./languageServer";

const SHAPES = `namespace TaskFlow.Domain;

public interface IShape { double Area(); }
public class Square(double side) : IShape
{
    public double Area() => side * side;
}
public static class ShapeUser
{
    public static double Total()
    {
        var shape = new Square(side: 2);
        var rounded = System.Math.Round(shape.Area(), 3);
        return rounded;
    }
    public static double Twice() => Total() * 2;
}
`;

const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration("csharpSolutionExplorer.languageServer");
const set = (key: string, value: unknown): Thenable<void> => settings().update(key, value, vscode.ConfigurationTarget.Workspace);
const phase = async (): Promise<string> =>
  (await vscode.commands.executeCommand<{ phase: string }>("csharpSolutionExplorer.internal.languageServerStatus")).phase;

/** The position of `needle` in the document, one character in. */
function at(document: vscode.TextDocument, needle: string): vscode.Position {
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `"${needle}" is not in ${document.fileName}`);
  return document.positionAt(offset + 1);
}

/** The hints' texts, once the server's answer passes `ready`. */
async function inlayHints(document: vscode.TextDocument, what: string, ready: (labels: string[]) => boolean): Promise<string[]> {
  return waitFor(what, 60_000, async () => {
    const whole = document.validateRange(new vscode.Range(0, 0, document.lineCount, 0));
    const hints = await vscode.commands.executeCommand<vscode.InlayHint[] | undefined>("vscode.executeInlayHintProvider", document.uri, whole);
    const labels = (hints ?? []).map((h) => (typeof h.label === "string" ? h.label : h.label.map((part) => part.value).join("")));
    return ready(labels) ? labels : undefined;
  });
}

async function codeLenses(document: vscode.TextDocument, what: string, ready: (titles: string[]) => boolean): Promise<vscode.CodeLens[]> {
  return waitFor(what, 60_000, async () => {
    const lenses = await vscode.commands.executeCommand<vscode.CodeLens[] | undefined>("vscode.executeCodeLensProvider", document.uri, 100);
    return lenses && ready(lenses.map((lens) => lens.command?.title ?? "")) ? lenses : undefined;
  });
}

// One of each kind of hint: `var` in four forms, a lambda, `new()`, literal and other arguments.
const HINTS = `namespace TaskFlow.Domain;

public static class Hints
{
    public static void Run(System.Collections.Generic.List<int> numbers)
    {
        var half = System.Math.Round(0.5, 2);
        var (left, right) = (1L, 'x');
        foreach (var number in numbers)
        {
            int.TryParse("7", out var parsed);
        }
        System.Func<byte, byte> same = item => item;
        System.Text.StringBuilder builder = new();
        numbers.Add(numbers.Count);
    }
}
`;
const VAR_HINTS = ["char", "double", "int", "int", "long"];
const LITERAL_NAMES = ["digits:", "s:", "value:"];

const isName = (label: string): boolean => label.endsWith(":");
/** The type hints without their nullable mark, and the parameter names, each sorted. */
const kinds = (labels: string[]) => ({
  types: labels.filter((label) => !isName(label)).map((label) => label.replace(/\?$/, "")).sort(),
  names: labels.filter(isName).sort(),
});
const sameHints = (types: string[], names: string[]) => (labels: string[]) =>
  JSON.stringify(kinds(labels)) === JSON.stringify({ types: [...types].sort(), names: [...names].sort() });

test("inlay hints show `var` types and names of literals, and follow their settings without a restart", 180_000, async () => {
  await withScratchFile("src/TaskFlow.Domain/Hints.cs", HINTS, async (document) => {
    // Waits, because a new file is first read on its own, without the project.
    await inlayHints(document, "the default hints", sameHints(VAR_HINTS, LITERAL_NAMES));
    try {
      await set("inlayHints.types", "none");
      await set("inlayHints.parameterNames", "none");
      await inlayHints(document, "no hints", (labels) => labels.length === 0);
      await set("inlayHints.types", "all");
      await set("inlayHints.parameterNames", "all");
      // Also the lambda's `byte`, the `StringBuilder` of `new()` and the names of the other arguments.
      await inlayHints(document, "all hints", (labels) => {
        const { types, names } = kinds(labels);
        return types.includes("byte") && types.includes("StringBuilder") && names.includes("item:") && names.includes("result:");
      });
      assert.equal(await phase(), "running", "changing an inlay hint setting restarted the server");
    } finally {
      await set("inlayHints.types", undefined);
      await set("inlayHints.parameterNames", undefined);
    }
    await inlayHints(document, "the default hints again", sameHints(VAR_HINTS, LITERAL_NAMES));
  });
});

test("CodeLens counts references, opens them, and can be turned off", 180_000, async () => {
  await withScratchFile("src/TaskFlow.Domain/Shapes.cs", SHAPES, async (document) => {
    const lenses = await codeLenses(document, "reference counts", (titles) => titles.includes("1 reference"));
    const total = lenses.find((lens) => lens.range.start.line === at(document, "Total()").line);
    assert.equal(total?.command?.command, "roslyn.client.peekReferences");
    assert.equal(total.command.title, "1 reference");
    await vscode.commands.executeCommand(total.command.command, ...(total.command.arguments ?? []));
    await vscode.commands.executeCommand("closeReferenceSearch");
    try {
      await set("codeLens.references", false);
      await codeLenses(document, "no reference counts", (titles) => !titles.some((title) => /reference/.test(title)));
    } finally {
      await set("codeLens.references", undefined);
    }
    await codeLenses(document, "reference counts again", (titles) => titles.includes("1 reference"));
  });
});

test("the Run Test CodeLens can be turned off", 180_000, async () => {
  const [file] = await vscode.workspace.findFiles("tests/TaskFlow.Tests.XUnitV3/**/*Tests.cs", "**/{bin,obj}/**", 1);
  assert.ok(file, "no test file in the xUnit v3 project");
  const document = await openFile(vscode.workspace.asRelativePath(file, false));
  const hasRunTest = (titles: string[]): boolean => titles.some((title) => /Run .*Test/.test(title));
  await codeLenses(document, "the Run Test lens", hasRunTest);
  try {
    await set("codeLens.tests", false);
    await codeLenses(document, "no Run Test lens", (titles) => titles.length > 0 && !hasRunTest(titles));
  } finally {
    await set("codeLens.tests", undefined);
  }
});

test("shows the call hierarchy and the type hierarchy", 180_000, async () => {
  // Not Shapes.cs: right after the test above the server may still answer for its file.
  await withScratchFile("src/TaskFlow.Domain/Hierarchy.cs", SHAPES, async (document) => {
    /** Waits for `expected` among what `command` gives for the item that `prepare` finds at `needle`. */
    const related = async (prepare: string, needle: string, command: string, expected: string): Promise<void> => {
      let names: string[] = [];
      await waitFor(`${command} of ${needle}`, 60_000, async () => {
        const [item] = (await vscode.commands.executeCommand<unknown[] | undefined>(`vscode.${prepare}`, document.uri, at(document, needle))) ?? [];
        const found = item ? await vscode.commands.executeCommand<Related[] | undefined>(`vscode.${command}`, item) : undefined;
        names = (found ?? []).map((entry) => (entry.from ?? entry.to ?? entry).name ?? "");
        return names.includes(expected) ? true : undefined;
      }).catch((error: unknown) => assert.fail(`${String(error)}\nFound: ${names.join(", ")}`));
    };
    await related("prepareCallHierarchy", "Total()", "provideIncomingCalls", "ShapeUser.Twice()");
    await related("prepareCallHierarchy", "Total()", "provideOutgoingCalls", "Square.Area()");
    await related("prepareTypeHierarchy", "Square(double", "provideSupertypes", "IShape");
    await related("prepareTypeHierarchy", "IShape {", "provideSubtypes", "Square");
  });
});

/** A caller, a called member or a type. */
interface Related {
  name?: string;
  from?: { name: string };
  to?: { name: string };
}

test("colours a C# file with semantic tokens and opens source-generated code", 180_000, async () => {
  const document = await openFile("src/TaskFlow.Domain/Validation/TagNamePattern.cs");
  await waitFor("semantic tokens", 120_000, async () => {
    const tokens = await vscode.commands.executeCommand<vscode.SemanticTokens | undefined>("vscode.provideDocumentSemanticTokens", document.uri);
    return tokens && tokens.data.length > 0 ? true : undefined;
  });
  const generated = await waitFor("the generated half of Instance()", 120_000, async () => {
    const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
      "vscode.executeImplementationProvider",
      document.uri,
      at(document, "Instance().IsMatch"),
    );
    return found
      ?.map((location) => ("targetUri" in location ? location.targetUri : location.uri))
      .find((uri) => uri.scheme === "roslyn-source-generated");
  });
  assert.match((await vscode.workspace.openTextDocument(generated)).getText(), /partial class TagNamePattern/);
});

test("Razor files get CodeLens and the call hierarchy", 180_000, async () => {
  const document = await openFile("src/TaskFlow.Web/Components/Pages/Tasks/TaskBoard.razor");
  await codeLenses(document, "reference counts in Razor", (titles) => titles.some((title) => /reference/.test(title)));
  await waitFor("the call hierarchy in Razor", 60_000, async () => {
    const items = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>("vscode.prepareCallHierarchy", document.uri, at(document, "GetStatusColor(status)"));
    return items?.length ? true : undefined;
  });
  // By default: the types behind `var`, no lambda types and nothing from the generated code.
  await inlayHints(document, "the default hints in Razor", (labels) => labels.includes("AppTaskStatus") && !labels.includes("template:"));
  try {
    await set("codeLens.references", false);
    await codeLenses(document, "no reference counts in Razor", (titles) => !titles.some((title) => /reference/.test(title)));
  } finally {
    await set("codeLens.references", undefined);
  }
});

const RAZOR_HINTS = `@page "/hints"

<p title="@Format(half, true)">@Format(1, false)</p>

@code {
    private double half = 0.5;

    private string Format(double number, bool upper)
    {
        var text = System.Math.Round(number, 2).ToString();
        System.Func<byte, byte> same = item => item;
        return text;
    }
}
`;

test("inlay hints in Razor follow the settings", 180_000, async () => {
  await withScratchFile("src/TaskFlow.Web/Components/Hints.razor", RAZOR_HINTS, async (document) => {
    const show = (what: string, ready: (labels: string[]) => boolean) => inlayHints(document, what, ready);
    // The type behind `var`, not the lambda's `byte`, and the names for the literals.
    await show("default", (labels) =>
      labels.includes("digits:") && labels.includes("upper:") && labels.some((label) => label.startsWith("string")) && !labels.includes("byte"));
    try {
      await set("inlayHints.types", "none");
      await set("inlayHints.parameterNames", "none");
      await show("none", (labels) => labels.length === 0);
      await set("inlayHints.types", "all");
      await set("inlayHints.parameterNames", "all");
      // The lambda's `byte` too. The server's Razor handler names literal arguments only.
      await show("all", (labels) => labels.includes("byte") && labels.includes("digits:") && labels.some((label) => label.startsWith("string")));
    } finally {
      await set("inlayHints.types", undefined);
      await set("inlayHints.parameterNames", undefined);
    }
  });
});

/** The text Format Document would give, once it passes `ready`. */
async function formatted(document: vscode.TextDocument, what: string, ready: (text: string) => boolean): Promise<string> {
  return waitFor(what, 60_000, async () => {
    const edits = await vscode.commands.executeCommand<vscode.TextEdit[] | undefined>("vscode.executeFormatDocumentProvider", document.uri, { tabSize: 4, insertSpaces: true });
    let text = document.getText();
    for (const edit of [...(edits ?? [])].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start))) {
      text = text.slice(0, document.offsetAt(edit.range.start)) + edit.newText + text.slice(document.offsetAt(edit.range.end));
    }
    text = text.replace(/\r\n/g, "\n");
    return ready(text) ? text : undefined;
  });
}

const USINGS = `using Zeta = System.Text.StringBuilder;
using TaskFlow.Domain.Entities;
// about Linq
using System.Linq;
using System;

namespace TaskFlow.Domain;

public class Usings
{
public int One() => 1;
}
`;

const SORTED_USINGS =
  "using System;\n// about Linq\nusing System.Linq;\nusing TaskFlow.Domain.Entities;\nusing Zeta = System.Text.StringBuilder;";
const usingsOf = (text: string): string => text.slice(0, text.indexOf("namespace")).replace(/\r\n/g, "\n").trim();

const formatEdits = async (document: vscode.TextDocument): Promise<vscode.TextEdit[]> =>
  (await vscode.commands.executeCommand<vscode.TextEdit[] | undefined>("vscode.executeFormatDocumentProvider", document.uri, {
    tabSize: 4,
    insertSpaces: true,
  })) ?? [];

test("sorts `using` lines when formatting, unless its setting is off", 180_000, async () => {
  await withScratchFile("src/TaskFlow.Domain/Usings.cs", USINGS, async (document) => {
    const indented = (text: string): boolean => text.includes("    public int One()");
    // None of them is used: all stay. The comment moves with its line.
    assert.equal(usingsOf(await formatted(document, "sorted usings", (text) => text.startsWith("using System;"))), SORTED_USINGS);
    try {
      await set("formatting.sortUsings", false);
      const unsorted = await formatted(document, "unsorted usings", (text) => indented(text) && text.startsWith("using Zeta"));
      assert.equal(usingsOf(unsorted), usingsOf(USINGS));
    } finally {
      await set("formatting.sortUsings", undefined);
    }
  });
});

test("formatting with sorted `using` lines is stable and keeps CRLF and BOM", 180_000, async () => {
  const windows = "\uFEFF" + USINGS.replace(/\n/g, "\r\n");
  await withScratchFile("src/TaskFlow.Domain/WindowsUsings.cs", windows, async (document) => {
    await applyFormat(document, (text) => usingsOf(text) === SORTED_USINGS);
    // The server answers for this file now, so no edits means nothing to change.
    assert.deepEqual(await formatEdits(document), [], "a second format changes the file again");
    // `save` answers false while another program holds the file, which happens on Windows.
    await waitFor("the document to be saved", 10_000, async () => ((await document.save()) ? true : undefined));
    const saved = readFileSync(document.fileName, "utf8");
    assert.ok(saved.startsWith("\uFEFFusing System;\r\n"), "the BOM or the sorted first line is gone");
    assert.doesNotMatch(saved, /(^|[^\r])\n/, "a line ending became LF");
  });
});

/** Formats the document itself, once the result passes `ready`. */
async function applyFormat(document: vscode.TextDocument, ready: (text: string) => boolean): Promise<void> {
  await formatted(document, "format edits", ready);
  const edit = new vscode.WorkspaceEdit();
  edit.set(document.uri, await formatEdits(document));
  assert.ok(await vscode.workspace.applyEdit(edit), "applying the formatted text failed");
}

const LIBRARY_CALLS = `using FluentValidation;

namespace TaskFlow.Application;

public static class LibraryCalls
{
    public static void Run() => new InlineValidator<string>().RuleFor(x => x).NotEmpty();
}
`;

/** The document Go to Definition on `needle` leads to, outside the workspace. */
async function definitionOf(document: vscode.TextDocument, needle: string): Promise<vscode.TextDocument> {
  const uri = await waitFor(`the definition of ${needle}`, 120_000, async () => {
    const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>("vscode.executeDefinitionProvider", document.uri, at(document, needle));
    return found?.map((l) => ("targetUri" in l ? l.targetUri : l.uri)).find((target) => target.path.includes("MetadataAsSource"));
  });
  const target = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(target);
  return target;
}

test("Go to Definition into a NuGet package shows code, also after a server restart", 300_000, async () => {
  await withScratchFile("src/TaskFlow.Application/LibraryCalls.cs", LIBRARY_CALLS, async (document) => {
    const code = await definitionOf(document, "RuleFor(");
    assert.equal(code.languageId, "csharp");
    assert.match(code.getText(), /Decompiled with/);
    assert.match(code.getText(), /\breturn\b/);
    try {
      await set("navigation.decompiledSources", false);
      // Read again without a restart. `NotEmpty` is in another type, so nothing is cached for it.
      await waitFor("signatures only", 60_000, async () => {
        const signatures = await definitionOf(document, "NotEmpty(");
        return signatures.getText().includes("Decompiled with") ? undefined : true;
      });
      assert.equal(await phase(), "running", "changing the setting restarted the server");
    } finally {
      await set("navigation.decompiledSources", undefined);
    }

    // The restarted server no longer knows the file; it must not fill it with errors.
    await vscode.window.showTextDocument(code);
    await vscode.commands.executeCommand("csharpSolutionExplorer.languageServer.restart");
    await waitFor("the server running again", 180_000, async () => ((await phase()) === "running" ? true : undefined));
    await waitFor("the server answering for the library file", 120_000, async () => {
      const symbols = await vscode.commands.executeCommand<unknown[] | undefined>("vscode.executeDocumentSymbolProvider", code.uri);
      return symbols?.length ? true : undefined;
    });
    await new Promise((resolve) => setTimeout(resolve, 5000));
    assert.deepEqual(vscode.languages.getDiagnostics(code.uri).map((d) => d.message).slice(0, 3), []);
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
  });
});
