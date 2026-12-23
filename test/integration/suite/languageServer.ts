import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { outputChannelText, scenarioSetup, test, waitFor } from "./harness";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

const workspace = (): string => process.env.CSE_IT_WORKSPACE ?? "";
const FORMAT_OPTIONS: vscode.FormattingOptions = { tabSize: 4, insertSpaces: true };

export async function openFile(relative: string, text?: string): Promise<vscode.TextDocument> {
  const file = path.join(workspace(), relative);
  if (text !== undefined) {
    writeFileSync(file, text);
  }
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  await vscode.window.showTextDocument(document);
  return document;
}

/**
 * Runs `body` against a scratch file and removes the file afterwards, so later tests (the Test
 * Explorer builds the whole solution) never see a deliberately broken or messy source.
 */
export async function withScratchFile(relative: string, text: string, body: (document: vscode.TextDocument) => Promise<void>): Promise<void> {
  const document = await openFile(relative, text);
  try {
    await body(document);
  } finally {
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    rmSync(document.fileName, { force: true });
  }
}

/**
 * Formats the document and returns its text. With `ready`, the edits are asked for again until the
 * text they would give passes it: the first request for a Razor file can come while the server still
 * loads its project, and the HTML part then misses the 5 s wait for its virtual HTML document (as in
 * Microsoft's client), which a slow CI machine (macOS) hits. That checks the formatting, not the
 * machine's speed.
 */
async function format(document: vscode.TextDocument, ready?: (text: string) => boolean): Promise<string> {
  const edits = await waitFor(`format edits for ${path.basename(document.fileName)}`, 60_000, async () => {
    const result = await vscode.commands.executeCommand<vscode.TextEdit[] | undefined>(
      "vscode.executeFormatDocumentProvider",
      document.uri,
      FORMAT_OPTIONS,
    );
    if (!result || result.length === 0) {
      return undefined;
    }
    return !ready || ready(applyToText(document, result)) ? result : undefined;
  });
  const edit = new vscode.WorkspaceEdit();
  edit.set(document.uri, edits);
  assert.ok(await vscode.workspace.applyEdit(edit), "applying the format edits failed");
  return document.getText().replace(/\r\n/g, "\n");
}

/** The document's text with `edits` applied, without changing the document. */
function applyToText(document: vscode.TextDocument, edits: vscode.TextEdit[]): string {
  let text = document.getText();
  const byOffset = edits
    .map((e) => ({ start: document.offsetAt(e.range.start), end: document.offsetAt(e.range.end), newText: e.newText }))
    .sort((a, b) => b.start - a.start);
  for (const e of byOffset) {
    text = text.slice(0, e.start) + e.newText + text.slice(e.end);
  }
  return text.replace(/\r\n/g, "\n");
}

// A setup test: later language-server tests of this scenario need the loaded solution.
scenarioSetup("several", "language server loads the solution and answers for a C# file", 600_000, async () => {
  const document = await openFile("src/TaskFlow.Domain/Entities/Tag.cs");
  const symbols = await waitFor("document symbols from the language server", 590_000, async () => {
    const result = await vscode.commands.executeCommand<vscode.DocumentSymbol[] | undefined>(
      "vscode.executeDocumentSymbolProvider",
      document.uri,
    );
    return result && result.length > 0 ? result : undefined;
  });
  const names: string[] = [];
  const collect = (list: vscode.DocumentSymbol[]): void => {
    for (const symbol of list) {
      names.push(symbol.name.split(" : ")[0]);
      collect(symbol.children);
    }
  };
  collect(symbols);
  for (const expected of ["Tag", "Id", "Name", "Tasks"]) {
    assert.ok(names.includes(expected), `symbol ${expected} missing in ${names.join(", ")}`);
  }
  assert.match(outputChannelText("C# Language Server"), /\S/, "the C# Language Server channel wrote nothing");
});

test("reports a compile error in a new file", 180_000, async () => {
  await withScratchFile(
    "src/TaskFlow.Domain/Broken.cs",
    'namespace TaskFlow.Domain;\n\npublic class Broken\n{\n    public int Count() => "text";\n}\n',
    async (document) => {
      const diagnostic = await waitFor("CS0029 in Broken.cs", 170_000, () =>
        vscode.languages.getDiagnostics(document.uri).find((d) => {
          const code = typeof d.code === "object" ? d.code.value : d.code;
          return String(code) === "CS0029";
        }),
      );
      assert.equal(diagnostic.severity, vscode.DiagnosticSeverity.Error);
      assert.equal(diagnostic.range.start.line, 4);
    },
  );
});

type MarkerCounts = Record<string, { errors: number; warnings: number }>;
const problemMarkers = (): Thenable<MarkerCounts> =>
  vscode.commands.executeCommand<MarkerCounts>("csharpSolutionExplorer.internal.problemMarkers");

test("an error marks its project, the solution folder above it and the solution, and goes again", 180_000, async () => {
  const errorsOf = (counts: MarkerCounts, scheme: string, pathEnd: string): number =>
    Object.entries(counts)
      .filter(([key]) => {
        const uri = vscode.Uri.parse(key);
        return uri.scheme === scheme && uri.path.endsWith(pathEnd);
      })
      .reduce((sum, [, count]) => sum + count.errors, 0);
  const domain = (counts: MarkerCounts): number => errorsOf(counts, "csharp-project-node", "/TaskFlow.Domain.csproj");
  // The project's marker is compared with the errors the language server reports for its files, not
  // with a count taken before: an error of an earlier test's deleted file can still be reported then
  // and go while this one comes (seen on the slower macOS runner), which leaves the count unchanged.
  // Windows paths compare without case: VS Code gives the drive as "d:", the workspace as "D:".
  const comparable = (p: string): string => (process.platform === "win32" ? p.toLowerCase() : p);
  const domainDir = comparable(path.join(workspace(), "src", "TaskFlow.Domain") + path.sep);
  const reported = (): number =>
    vscode.languages
      .getDiagnostics()
      .filter(([uri]) => uri.scheme === "file" && comparable(uri.fsPath).startsWith(domainDir))
      .reduce((sum, [, diagnostics]) => sum + diagnostics.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length, 0);
  const markerMatches = async (): Promise<MarkerCounts | undefined> => {
    const now = await problemMarkers();
    return domain(now) === reported() ? now : undefined;
  };
  let scratch: vscode.Uri | undefined;
  await withScratchFile(
    "src/TaskFlow.Domain/BrokenMarker.cs",
    'namespace TaskFlow.Domain;\n\npublic class BrokenMarker\n{\n    public int Count() => "text";\n}\n',
    async (document) => {
      scratch = document.uri;
      const counts = await waitFor("the TaskFlow.Domain project to be marked with its error", 170_000, async () =>
        vscode.languages.getDiagnostics(document.uri).some((d) => d.severity === vscode.DiagnosticSeverity.Error)
          ? markerMatches()
          : undefined,
      );
      assert.ok(domain(counts) > 0, "the project is not marked");
      assert.ok(errorsOf(counts, "csharp-solution-node", ".slnx") + errorsOf(counts, "csharp-solution-node", ".sln") > 0, "the solution is not marked");
      assert.ok(errorsOf(counts, "csharp-solution-folder-node", "") > 0, "no solution folder is marked");
    },
  );
  await waitFor("the project's marker to go with the error", 120_000, async () =>
    scratch && vscode.languages.getDiagnostics(scratch).length === 0 ? markerMatches() : undefined,
  );
});

test("an error in a nested file marks the file it is nested under", 180_000, async () => {
  const marked = async (): Promise<number> => {
    const entry = Object.entries(await problemMarkers()).find(([key]) => {
      const uri = vscode.Uri.parse(key);
      return uri.scheme === "file" && uri.path.endsWith("/Components/Pages/NotFound.razor");
    });
    return entry?.[1].errors ?? 0;
  };
  await withScratchFile(
    "src/TaskFlow.Web/Components/Pages/NotFound.razor.cs",
    'namespace TaskFlow.Web.Components.Pages;\n\npublic class NotFoundBroken\n{\n    public int Count() => "text";\n}\n',
    async () => {
      await waitFor("NotFound.razor to be marked", 170_000, async () => ((await marked()) > 0 ? true : undefined));
    },
  );
  await waitFor("NotFound.razor's marker to go with the error", 120_000, async () =>
    (await marked()) === 0 ? true : undefined,
  );
});

interface ErrorListRow {
  id: string;
  severity: string;
  code: string;
  helpUrl?: string;
  project: string;
  file: string;
  line: number;
}
const errorList = (): Thenable<ErrorListRow[]> =>
  vscode.commands.executeCommand<ErrorListRow[]>("csharpSolutionExplorer.internal.errorList");

test("the Error List lists a compile error with its project, file, line and help link", 180_000, async () => {
  await withScratchFile(
    "src/TaskFlow.Domain/BrokenList.cs",
    'namespace TaskFlow.Domain;\n\npublic class BrokenList\n{\n    public int Count() => "text";\n}\n',
    async () => {
      const row = await waitFor("CS0029 in the Error List", 170_000, async () =>
        (await errorList()).find((entry) => entry.file === "BrokenList.cs" && entry.code === "CS0029"),
      );
      assert.equal(row.severity, "error");
      assert.equal(row.project, "TaskFlow.Domain");
      assert.equal(row.line, 5);
      assert.match(row.helpUrl ?? "", /^https:\/\//);
    },
  );
});

test("Suppress > In Source wraps the warning's line in #pragma lines", 180_000, async () => {
  await withScratchFile(
    "src/TaskFlow.Domain/Unused.cs",
    "namespace TaskFlow.Domain;\n\npublic class Unused\n{\n    public void Run()\n    {\n        int unused;\n    }\n}\n",
    async (document) => {
      const row = await waitFor("CS0168 in the Error List", 170_000, async () =>
        (await errorList()).find((entry) => entry.file === "Unused.cs" && entry.code === "CS0168"),
      );
      await vscode.commands.executeCommand("csharpSolutionExplorer.errorList.suppressInSource", { entryId: row.id });
      await waitFor("the #pragma lines", 30_000, () =>
        /#pragma warning disable CS0168[^\n]*\n\s*int unused;\n#pragma warning restore CS0168/.test(document.getText()) ? true : undefined,
      );
    },
  );
});

test("Quick Fix in the Error List applies the language server's fix", 180_000, async () => {
  await withScratchFile(
    "src/TaskFlow.Domain/Fixable.cs",
    "namespace TaskFlow.Domain;\n\npublic class Fixable\n{\n    public void Run()\n    {\n        int unused;\n    }\n}\n",
    async (document) => {
      const row = await waitFor("CS0168 in the Error List", 170_000, async () =>
        (await errorList()).find((entry) => entry.file === "Fixable.cs" && entry.code === "CS0168"),
      );
      const titles = await vscode.commands.executeCommand<string[]>("csharpSolutionExplorer.internal.errorListQuickFix", row.id);
      const remove = titles.find((title) => /remove unused variable/i.test(title));
      assert.ok(remove, `no "Remove unused variable" among ${JSON.stringify(titles)}`);
      assert.ok(!titles.some((title) => /^suppress or configure/i.test(title)), "the suppress group stays in Suppress");
      await vscode.commands.executeCommand("csharpSolutionExplorer.internal.errorListQuickFix", row.id, remove);
      await waitFor("the variable removed", 30_000, () => (!document.getText().includes("int unused;") ? true : undefined));
    },
  );
});

test("formats a C# file", 120_000, async () => {
  await withScratchFile(
    "src/TaskFlow.Domain/Messy.cs",
    "namespace TaskFlow.Domain;\n\npublic class Messy\n{\npublic int One( )\n{\nreturn 1 ;\n}\n}\n",
    async (document) => {
      const text = await format(document);
      assert.match(text, /public class Messy\n\{\n {4}public int One\(\)\n {4}\{\n {8}return 1;\n {4}\}\n\}/);
    },
  );
});

test("formats a Razor file", 180_000, async () => {
  await withScratchFile(
    "src/TaskFlow.Web/Components/Messy.razor",
    "<div>\n<p>@count</p>\n</div>\n\n@code {\nprivate int count=1;\n}\n",
    async (document) => {
      assert.equal(document.languageId, "aspnetcorerazor");
      const htmlIndented = (text: string): boolean => /^ {4}<p>@count<\/p>$/m.test(text);
      const text = await format(document, htmlIndented);
      assert.match(text, /^ {4}<p>@count<\/p>$/m, "the HTML part was not indented");
      assert.match(text, /^ {4}private int count = 1;$/m, "the C# part was not formatted");
    },
  );
});
