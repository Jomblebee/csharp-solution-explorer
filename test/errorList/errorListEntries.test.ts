import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  copyText,
  countEntries,
  defaultOrder,
  helpUrl,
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
