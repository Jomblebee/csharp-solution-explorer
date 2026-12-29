import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addSolutionFolder,
  addSolutionProject,
  renameSolutionFolder,
  solutionFolderNameError,
  solutionNameError,
} from "../../../src/solutionExplorer/parsers/solutionEdits.js";
import { CSHARP_PROJECT_TYPE_GUID, SOLUTION_FOLDER_TYPE_GUID } from "../../../src/solutionExplorer/parsers/slnParser.js";

const guid = (n: number): string => `{00000000-0000-0000-0000-00000000000${n}}`;
const entry = (type: string, name: string, path: string, n: number): string =>
  `Project("${type}") = "${name}", "${path}", "${guid(n)}"\nEndProject\n`;

// src/{core/, App}, tests/
const sln =
  "Microsoft Visual Studio Solution File, Format Version 12.00\n" +
  entry(SOLUTION_FOLDER_TYPE_GUID, "src", "src", 1) +
  entry(SOLUTION_FOLDER_TYPE_GUID, "core", "core", 2) +
  entry(CSHARP_PROJECT_TYPE_GUID, "App", "App\\App.csproj", 3) +
  entry(SOLUTION_FOLDER_TYPE_GUID, "tests", "tests", 4) +
  "Global\n\tGlobalSection(NestedProjects) = preSolution\n" +
  `\t\t${guid(2)} = ${guid(1)}\n\t\t${guid(3)} = ${guid(1)}\n` +
  "\tEndGlobalSection\nEndGlobal\n";

const slnx = `<Solution>
  <Folder Name="/src/">
    <Project Path="App/App.csproj" />
  </Folder>
  <Folder Name="/src/core/" />
  <Folder Name="/tests/" />
</Solution>
`;

describe("names in a .sln", () => {
  const folder = (name: string, parent?: number): string | undefined =>
    solutionNameError(sln, false, name, { kind: "solutionFolder", parent: parent ? guid(parent) : undefined });

  it("refuses a folder or project name of the same level, ignoring case", () => {
    assert.match(folder("SRC")!, /already has a folder 'src'/);
    assert.match(folder("Core", 1)!, /already has a folder 'src\/core'/);
    assert.match(folder("app", 1)!, /already has a project 'src\/App'/);
    assert.match(solutionNameError(sln, false, "tests", { kind: "project" })!, /folder 'tests'/);
  });

  it("allows the name on another level", () => {
    assert.equal(folder("core"), undefined);
    assert.equal(folder("App"), undefined);
    assert.equal(folder("src", 4), undefined);
  });

  it("refuses when writing too", () => {
    assert.throws(() => addSolutionFolder(sln, false, "src", undefined, guid(9)), /already has a folder/);
    assert.throws(() => addSolutionProject(sln, false, "App", "b/App.csproj", guid(1), guid(9)), /already has a project/);
    assert.throws(() => renameSolutionFolder(sln, false, guid(4), "Src"), /already has a folder/);
    assert.throws(() => renameSolutionFolder(sln, false, guid(2), "APP"), /already has a project/);
  });

  it("writes a free name", () => {
    assert.match(addSolutionFolder(sln, false, "core", undefined, guid(9)), /= "core", "core", "\{[0-9-]+9\}"/);
    assert.match(renameSolutionFolder(sln, false, guid(4), "Tests"), /= "Tests", "Tests"/);
  });

  it("does not count the moved entry itself", () => {
    const moving = { kind: "project", parent: guid(1), moving: guid(3) } as const;
    assert.equal(solutionNameError(sln, false, "App", moving), undefined);
  });
});

describe("names in a .slnx", () => {
  it("refuses a second folder or project of the same level", () => {
    assert.throws(() => addSolutionFolder(slnx, true, "Core", "src", guid(9)), /already has a folder 'src\/core'/);
    assert.throws(() => addSolutionProject(slnx, true, "app", "b/app.csproj", "src", guid(9)), /project 'src\/App'/);
    assert.throws(() => renameSolutionFolder(slnx, true, "tests", "SRC"), /already has a folder 'src'/);
  });

  it("allows a folder that is named like a project", () => {
    assert.match(addSolutionFolder(slnx, true, "App", "src", guid(9)), /<Folder Name="\/src\/App\/">/);
  });

  it("allows the name of the renamed folder in another case", () => {
    assert.match(renameSolutionFolder(slnx, true, "tests", "Tests"), /"\/Tests\/"/);
  });
});

describe("solutionFolderNameError", () => {
  const target = { kind: "solutionFolder" } as const;

  it("refuses empty names, separators and quotes, and taken names with spaces around", () => {
    assert.match(solutionFolderNameError(sln, false, " ", target)!, /empty/);
    for (const name of ["a/b", "a\\b", 'a"b']) {
      assert.match(solutionFolderNameError(sln, false, name, target)!, /must not contain/);
    }
    assert.match(solutionFolderNameError(sln, false, " src ", target)!, /already has a folder/);
    assert.equal(solutionFolderNameError(sln, false, "docs", target), undefined);
  });
});
