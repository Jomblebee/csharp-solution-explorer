import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import {
  changedKeys,
  describeCount,
  MarkerProject,
  nestedFileProblems,
  nestedProblems,
  problemsPerFile,
  rollUpFileProblems,
  rollUpProblems,
} from "../../src/solutionExplorer/problemMarkers/problemRollup.js";

const root = path.resolve("/repo");
const at = (...parts: string[]): string => path.join(root, ...parts);

// solution
// └─ src (folder)
//    ├─ Domain
//    └─ App
//       └─ App/Plugins/Plugin (a project inside App's folder)
const projects: MarkerProject[] = [
  { key: "domain", name: "domain", rootDir: at("src", "Domain"), containers: ["folder:src", "solution"] },
  { key: "app", name: "app", rootDir: at("src", "App"), containers: ["folder:src", "solution"] },
  { key: "plugin", name: "plugin", rootDir: at("src", "App", "Plugins", "Plugin"), containers: ["folder:src", "solution"] },
];

describe("rollUpProblems", () => {
  it("counts a file's problems on its project, the folders above it and the solution", () => {
    const counts = rollUpProblems(projects, [
      { fsPath: at("src", "Domain", "Entities", "Tag.cs"), severity: "warning" },
      { fsPath: at("src", "App", "Program.cs"), severity: "error" },
      { fsPath: at("src", "App", "Program.cs"), severity: "warning" },
    ]);
    assert.deepEqual(counts.get("domain"), { errors: 0, warnings: 1 });
    assert.deepEqual(counts.get("app"), { errors: 1, warnings: 1 });
    assert.deepEqual(counts.get("folder:src"), { errors: 1, warnings: 2 });
    assert.deepEqual(counts.get("solution"), { errors: 1, warnings: 2 });
    assert.equal(counts.get("plugin"), undefined);
  });

  it("gives a file to the deepest project, not to the one whose folder holds that project", () => {
    const counts = rollUpProblems(projects, [{ fsPath: at("src", "App", "Plugins", "Plugin", "P.cs"), severity: "error" }]);
    assert.deepEqual(counts.get("plugin"), { errors: 1, warnings: 0 });
    assert.equal(counts.get("app"), undefined);
  });

  it("does not take a sibling folder that only starts with the project's name", () => {
    const counts = rollUpProblems(projects, [{ fsPath: at("src", "DomainTests", "T.cs"), severity: "error" }]);
    assert.equal(counts.size, 0);
  });

  it("leaves out problems outside every project, such as solution items", () => {
    assert.equal(rollUpProblems(projects, [{ fsPath: at("Directory.Build.props"), severity: "warning" }]).size, 0);
  });

  it("compares paths without case where the file system does", () => {
    const counts = rollUpProblems(projects, [{ fsPath: at("SRC", "domain", "A.cs"), severity: "error" }], true);
    assert.deepEqual(counts.get("domain"), { errors: 1, warnings: 0 });
    assert.equal(rollUpProblems(projects, [{ fsPath: at("SRC", "domain", "A.cs"), severity: "error" }], false).size, 0);
  });

  it("counts a solution folder listed twice above a project once", () => {
    const twice: MarkerProject[] = [{ key: "p", name: "p", rootDir: at("p"), containers: ["folder", "folder", "solution"] }];
    const counts = rollUpProblems(twice, [{ fsPath: at("p", "A.cs"), severity: "error" }]);
    assert.deepEqual(counts.get("folder"), { errors: 1, warnings: 0 });
  });
});

describe("problems counted per file", () => {
  it("adds up each file's errors and warnings, one entry per file", () => {
    const files = problemsPerFile([
      { fsPath: "/a", severity: "error" },
      { fsPath: "/b", severity: "warning" },
      { fsPath: "/a", severity: "warning" },
      { fsPath: "/a", severity: "error" },
    ]);
    assert.deepEqual(files, [
      { fsPath: "/a", errors: 2, warnings: 1 },
      { fsPath: "/b", errors: 0, warnings: 1 },
    ]);
  });

  it("rolls up a file's whole count onto its project, folders and solution", () => {
    const counts = rollUpFileProblems(projects, [
      { fsPath: at("src", "App", "Program.cs"), errors: 3, warnings: 40 },
      { fsPath: at("src", "Domain", "Tag.cs"), errors: 0, warnings: 2 },
    ]);
    assert.deepEqual(counts.get("app"), { errors: 3, warnings: 40 });
    assert.deepEqual(counts.get("solution"), { errors: 3, warnings: 42 });
  });

  it("asks for a nested file's parent once per file, however many problems it has", () => {
    let asked = 0;
    const files = problemsPerFile(
      Array.from({ length: 1000 }, (_, i) => ({ fsPath: "/p/Index.razor.cs", severity: i % 2 ? "error" : "warning" }) as const),
    );
    const counts = nestedFileProblems(files, (fsPath) => {
      asked++;
      return fsPath === "/p/Index.razor.cs" ? "/p/Index.razor" : undefined;
    });
    assert.deepEqual(counts.get("/p/Index.razor"), { errors: 500, warnings: 500 });
    assert.equal(asked, 2);
  });
});

describe("changedKeys", () => {
  it("names the keys that appeared, went or changed count", () => {
    const before = new Map([
      ["same", { errors: 1, warnings: 0 }],
      ["gone", { errors: 0, warnings: 1 }],
      ["more", { errors: 1, warnings: 0 }],
    ]);
    const after = new Map([
      ["same", { errors: 1, warnings: 0 }],
      ["more", { errors: 2, warnings: 0 }],
      ["new", { errors: 0, warnings: 3 }],
    ]);
    assert.deepEqual(changedKeys(before, after).sort(), ["gone", "more", "new"]);
  });
});

describe("describeCount", () => {
  it("says errors and warnings in words, singular and plural", () => {
    assert.equal(describeCount({ errors: 1, warnings: 0 }), "1 error");
    assert.equal(describeCount({ errors: 2, warnings: 1 }), "2 errors, 1 warning");
    assert.equal(describeCount({ errors: 0, warnings: 3 }), "3 warnings");
  });
});

it("nested files' problems count on the file they are nested under", () => {
  const parents: Record<string, string> = {
    "/p/Index.razor.cs": "/p/Index.razor",
    "/p/Index.razor.css": "/p/Index.razor",
  };
  const counts = nestedProblems(
    [
      { fsPath: "/p/Index.razor.cs", severity: "error" },
      { fsPath: "/p/Index.razor.css", severity: "warning" },
      { fsPath: "/p/Index.razor", severity: "error" },
      { fsPath: "/p/Other.cs", severity: "error" },
    ],
    (fsPath) => parents[fsPath],
  );
  assert.deepEqual([...counts], [["/p/Index.razor", { errors: 1, warnings: 1 }]]);
});

it("nested problems follow a chain of parents and stop at a cycle", () => {
  const parents: Record<string, string> = { "/a": "/b", "/b": "/c", "/c": "/a" };
  const counts = nestedProblems([{ fsPath: "/a", severity: "warning" }], (fsPath) => parents[fsPath]);
  assert.deepEqual([...counts.keys()], ["/b", "/c"]);
});
