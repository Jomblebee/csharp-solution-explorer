// The C# shortcuts (snippets/csharp.json): each one, inserted by VS Code itself, must give code that compiles.

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { test, waitFor } from "./harness";
import { withScratchFile } from "./languageServer";
import { chooseSolution } from "./razorFeatures";

type Snippets = Record<string, { prefix: string; body: string[] }>;

const TYPES = ["class", "interface", "struct", "record", "enum", "exception"];
/** Each in a class of its own, as they all have the same names. */
const MEMBERS = ["prop", "propg", "propfull", "indexer", "svm", "sim"];

const marker = (prefix: string): string => `/*${prefix}*/`;

const code = (statements: string[]): string => `namespace TaskFlow.Domain.Snippets;

public class SnippetProbe
{
    private readonly int length = 3, expression = 0;
    private const int value = 1;
    private readonly int[] collection = [];
    private readonly IDisposable resource = null!;

    ${marker("ctor")}

    public void Work()
    {
${statements.map((prefix) => `        ${marker(prefix)}`).join("\n")}
    }
}

${MEMBERS.map((prefix) => `public class Probe_${prefix}\n{\n    ${marker(prefix)}\n}\n`).join("\n")}
${TYPES.map(marker).join("\n\n")}
`;

test("C# shortcuts: every one gives code that compiles", 240_000, async () => {
  await chooseSolution();
  const extension = vscode.extensions.getExtension("jomblebee.jomblebee-csharp-solution-explorer");
  assert.ok(extension);
  const file = vscode.Uri.file(path.join(extension.extensionPath, "snippets", "csharp.json"));
  const snippets = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(file))) as Snippets;
  const statements = Object.values(snippets)
    .map((s) => s.prefix)
    .filter((prefix) => ![...TYPES, ...MEMBERS, "ctor"].includes(prefix));

  // The part after the first dot is not the class's name.
  await withScratchFile("src/TaskFlow.Domain/SnippetProbe.Part.cs", code(statements), async (document) => {
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor);
    for (const { prefix, body } of Object.values(snippets)) {
      const start = document.getText().indexOf(marker(prefix));
      assert.ok(start >= 0, `no place for ${prefix}`);
      editor.selection = new vscode.Selection(document.positionAt(start), document.positionAt(start + marker(prefix).length));
      await editor.insertSnippet(new vscode.SnippetString(body.join("\n")));
      await vscode.commands.executeCommand("leaveSnippet");
    }
    assert.match(document.getText(), /public SnippetProbe\(\)\n/);
    assert.match(document.getText(), /if \(true\)\n {8}\{\n {12}\/\*if\*\/\n {8}\}/, "the selected code goes into the block");

    // An error of our own at the very end tells when the server has checked the final text.
    await editor.edit((edit) => edit.insert(document.positionAt(document.getText().length), "public class Last { int i = \"\"; }\n"));
    const errors = (): string[] =>
      vscode.languages
        .getDiagnostics(document.uri)
        .filter((d) => d.severity === vscode.DiagnosticSeverity.Error)
        .map((d) => `${d.range.start.line + 1}: ${typeof d.code === "object" ? d.code.value : d.code} ${d.message}`);
    const last = `${document.lineCount - 1}: `;
    await waitFor("the server to check the file", 60_000, () => (errors().some((e) => e.startsWith(last)) ? true : undefined));
    assert.deepEqual(errors().filter((e) => !e.startsWith(last)), [], document.getText());
  });
});

test("C# shortcuts: prop is offered in C# and Razor files", 240_000, async () => {
  await chooseSolution();
  for (const [name, text] of [
    ["src/TaskFlow.Domain/SnippetOffer.cs", "public class SnippetOffer\n{\n    prop\n}\n"],
    ["src/TaskFlow.Web/Components/SnippetOffer.razor", "@code {\n    prop\n}\n"],
  ] as const) {
    await withScratchFile(name, text, async (document) => {
      const list = await vscode.commands.executeCommand<vscode.CompletionList>(
        "vscode.executeCompletionItemProvider",
        document.uri,
        document.positionAt(text.indexOf("prop") + 4),
      );
      const found = list.items.filter((i) => i.kind === vscode.CompletionItemKind.Snippet && (typeof i.label === "string" ? i.label : i.label.label) === "prop");
      assert.equal(found.length, 1, name);
    });
  }
});
