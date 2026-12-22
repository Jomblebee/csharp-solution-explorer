import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  category,
  copyText,
  countEntries,
  defaultOrder,
  helpUrl,
  inDefaultOrder,
  packEntries,
  pragmaLines,
  RawProblem,
  toEntries,
} from "../../src/errorList/errorListEntries.js";

const problem = (overrides: Partial<RawProblem>): RawProblem => ({
  uri: "file:///repo/src/App/Program.cs",
  fsPath: "/repo/src/App/Program.cs",
  severity: 0,
  code: "CS0029",
  message: "Cannot implicitly convert type 'string' to 'int'",
  line: 4,
  character: 26,
  fromBuild: false,
  folder: "src/App",
  ...overrides,
});

describe("helpUrl", () => {
  it("takes the diagnostic's own link first", () => {
    assert.equal(helpUrl("CA1822", "https://example.test/ca1822"), "https://example.test/ca1822");
  });

  it("links the known families as Visual Studio does", () => {
    assert.equal(helpUrl("CS0029"), "https://msdn.microsoft.com/query/roslyn.query?appId=roslyn&k=k(CS0029)");
    assert.equal(helpUrl("CA1822"), "https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca1822");
    assert.equal(helpUrl("IDE0059"), "https://learn.microsoft.com/dotnet/fundamentals/code-analysis/style-rules/ide0059");
    assert.equal(helpUrl("NETSDK1004"), "https://learn.microsoft.com/dotnet/core/tools/sdk-errors/netsdk1004");
    assert.equal(helpUrl("NU1603"), "https://learn.microsoft.com/nuget/reference/errors-and-warnings/nu1603");
    assert.equal(helpUrl("MSB3277"), "https://learn.microsoft.com/visualstudio/msbuild/errors/msb3277");
  });

  it("knows no page for an unknown family or a code without a number", () => {
    assert.equal(helpUrl("RZ10012"), undefined);
    assert.equal(helpUrl("json"), undefined);
    assert.equal(helpUrl("CA1822", "not a link"), "https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca1822");
  });
});

describe("toEntries", () => {
  it("shows lines and columns one-based, the file name and the project", () => {
    const [entry] = toEntries([problem({})], () => "App");
    assert.equal(entry.line, 5);
    assert.equal(entry.column, 27);
    assert.equal(entry.file, "Program.cs");
    assert.equal(entry.project, "App");
    assert.equal(entry.severity, "error");
  });

  it("files information and hints under messages", () => {
    const entries = toEntries([problem({ severity: 2 }), problem({ severity: 3 })], () => undefined);
    assert.deepEqual(
      entries.map((entry) => entry.severity),
      ["message", "message"],
    );
    assert.equal(entries[0].project, "");
  });

  it("offers Suppress for warnings and messages with a code in a C# file, never for errors", () => {
    const entries = toEntries(
      [
        problem({ severity: 0 }),
        problem({ severity: 1, code: "CS0168" }),
        problem({ severity: 3, code: "IDE0059" }),
        problem({ severity: 1, code: undefined }),
        problem({ severity: 1, fsPath: "/repo/appsettings.json", uri: "file:///repo/appsettings.json", code: "519" }),
      ],
      () => "App",
    );
    assert.deepEqual(
      entries.map((entry) => entry.canSuppress),
      [false, true, true, false, false],
    );
  });
});

describe("order, counts and copy", () => {
  const entries = toEntries(
    [
      problem({ severity: 1, code: "CS0168", line: 9 }),
      problem({ severity: 2, code: "IDE0059" }),
      problem({ severity: 0, fsPath: "/repo/src/Domain/Tag.cs", uri: "file:///repo/src/Domain/Tag.cs" }),
      problem({ severity: 0, line: 1 }),
    ],
    (fsPath) => (fsPath.includes("/Domain/") ? "Domain" : "App"),
  );

  it("puts errors first, then warnings, then messages; within them project, file and line", () => {
    assert.deepEqual(
      [...entries].sort(defaultOrder).map((entry) => `${entry.severity} ${entry.project} ${entry.line}`),
      ["error App 2", "error Domain 5", "warning App 10", "message App 5"],
    );
  });

  it("counts each severity", () => {
    assert.deepEqual(countEntries(entries), { errors: 2, warnings: 1, messages: 1 });
  });

  it("copies rows as Visual Studio does: the columns separated by tabs, under a header", () => {
    const text = copyText([entries[0]]);
    assert.equal(
      text,
      "Severity\tCode\tDescription\tProject\tFile\tLine\nWarning\tCS0168\tCannot implicitly convert type 'string' to 'int'\tApp\tProgram.cs\t10",
    );
  });
});

describe("pragmaLines", () => {
  it("puts the two lines at the start of the line, as the language server does", () => {
    assert.deepEqual(pragmaLines("CS0168"), {
      disable: "#pragma warning disable CS0168",
      restore: "#pragma warning restore CS0168",
    });
  });
});

describe("category", () => {
  it("takes the .NET analyzers' category from the rule's number range", () => {
    assert.equal(category("CA1062"), "Design");
    assert.equal(category("CA1822"), "Performance");
    assert.equal(category("CA2000"), "Reliability");
    assert.equal(category("CA2254"), "Usage");
    assert.equal(category("CA5394"), "Security");
  });

  it("names the other families by their tool", () => {
    assert.equal(category("CS0168"), "Compiler");
    assert.equal(category("IDE0059"), "Style");
    assert.equal(category("IDE1006"), "Naming");
    assert.equal(category("NU1603"), "NuGet");
    assert.equal(category("XYZ1"), "");
  });
});

describe("copyText with columns", () => {
  it("copies the visible columns in their order", () => {
    const [entry] = toEntries([problem({ severity: 1, code: "CA1822", tool: "csharp" })], () => "App");
    assert.equal(
      copyText([entry], ["severity", "code", "category", "tool", "path", "column"]),
      "Severity\tCode\tCategory\tTool\tPath\tColumn\nWarning\tCA1822\tPerformance\tcsharp\tsrc/App\t27",
    );
  });

  it("names a build entry's tool MSBuild", () => {
    const [entry] = toEntries([problem({ fromBuild: true, tool: "build" })], () => "App");
    assert.equal(entry.tool, "MSBuild");
  });
});

describe("entry ids", () => {
  it("keep naming the same problem when the list around it changes", () => {
    const tag = problem({ code: "CS0168", line: 10 });
    const [before] = toEntries([tag], () => "App");
    const after = toEntries([problem({ code: "CS0029", line: 3 }), tag], () => "App");
    assert.equal(after[1].id, before.id);
    assert.notEqual(after[0].id, before.id);
  });

  it("stay unique for the same problem reported twice", () => {
    const twice = toEntries([problem({}), problem({})], () => "App");
    assert.notEqual(twice[0].id, twice[1].id);
  });

  it("are short, whatever the path and message (the list sends tens of thousands of them)", () => {
    const [entry] = toEntries([problem({ message: "x".repeat(500), fsPath: `/repo/${"deep/".repeat(40)}File.cs` })], () => "App");
    assert.equal(entry.id.length, 14);
  });

  it("stay unique across many problems", () => {
    const many = Array.from({ length: 20000 }, (_, i) => problem({ line: i % 400, message: `message ${i}` }));
    const ids = new Set(toEntries(many, () => "App").map((entry) => entry.id));
    assert.equal(ids.size, many.length);
  });
});

describe("inDefaultOrder", () => {
  it("orders files' entries exactly as sorting them all by defaultOrder does", () => {
    // A seeded mix of projects, names that sort differently by case and number, and lines.
    let seed = 7;
    const random = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const names = ["a.cs", "B.cs", "file10.cs", "file2.cs", "Ä.cs", "z.cs"];
    const problems = Array.from({ length: 3000 }, () => {
      const folder = `/repo/src/P${random(4)}/${["x", "Y", "z"][random(3)]}`;
      const fsPath = `${folder}/${names[random(names.length)]}`;
      return problem({ fsPath, uri: `file://${fsPath}`, severity: random(4), line: random(30), character: random(5), message: `m${random(1000)}` });
    });
    const entries = toEntries(problems, (fsPath) => ["App", "app", "Lib", ""][Number(fsPath.split("/")[3].slice(1))]);
    const byFile = new Map<string, typeof entries>();
    for (const entry of entries) {
      byFile.set(entry.uri, [...(byFile.get(entry.uri) ?? []), entry]);
    }
    const key = (entry: (typeof entries)[number]): string => `${entry.severity} ${entry.fsPath} ${entry.line}:${entry.column}`;
    assert.deepEqual(inDefaultOrder(byFile.values()).map(key), [...entries].sort(defaultOrder).map(key));
  });

  it("leaves out files without entries", () => {
    assert.deepEqual(inDefaultOrder([[], []]), []);
  });
});

describe("packEntries", () => {
  it("sends each file and rule once, and the webview unpacks exactly the entries", async () => {
    // A webview script without types: it puts its functions on globalThis.
    const script: string = "../../media/errorList/packedEntries.js";
    await import(script);
    const { unpackEntries } = (globalThis as unknown as { CseErrorListPacked: { unpackEntries: (packed: unknown) => unknown[] } })
      .CseErrorListPacked;
    const entries = toEntries(
      [
        problem({}),
        problem({ severity: 1, code: "CA1822", line: 9, tool: "csharp" }),
        problem({ severity: 2, code: "", line: 3, fromBuild: true, message: "no code" }),
        problem({ severity: 1, code: "IDE0059", codeHref: "https://example.test/ide0059", fsPath: "/repo/src/Lib/A.cs", uri: "file:///repo/src/Lib/A.cs", folder: "src/Lib" }),
      ],
      (fsPath) => (fsPath.includes("/Lib/") ? "Lib" : "App"),
    );
    const packed = packEntries(entries);
    assert.equal(packed.files.length, 2);
    assert.equal(packed.rules.length, 4);
    assert.deepEqual(unpackEntries(JSON.parse(JSON.stringify(packed))), entries);
  });

  it("is a fraction of the entries' size in a large repository", () => {
    const problems = Array.from({ length: 2000 }, (_, i) =>
      problem({ severity: 1, code: `CA${1000 + (i % 50)}`, line: i, fsPath: `/repo/src/App/File${i % 40}.cs`, uri: `file:///repo/src/App/File${i % 40}.cs` }),
    );
    const entries = toEntries(problems, () => "App");
    assert.ok(JSON.stringify(packEntries(entries)).length < JSON.stringify(entries).length / 2.5);
  });
});

describe("toEntries in a large repository", () => {
  it("asks for a file's project once, however many problems the file has", () => {
    const asked: string[] = [];
    const problems = [
      ...Array.from({ length: 50 }, (_, i) => problem({ line: i })),
      ...Array.from({ length: 50 }, (_, i) => problem({ line: i, fsPath: "/repo/src/Lib/Util.cs", uri: "file:///repo/src/Lib/Util.cs" })),
    ];
    const entries = toEntries(problems, (fsPath) => {
      asked.push(fsPath);
      return fsPath.includes("/Lib/") ? "Lib" : "App";
    });
    assert.deepEqual(asked, ["/repo/src/App/Program.cs", "/repo/src/Lib/Util.cs"]);
    assert.equal(entries[0].project, "App");
    assert.equal(entries[99].project, "Lib");
  });
});
