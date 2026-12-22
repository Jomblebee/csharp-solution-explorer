import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { moveSlnxFolder, moveSlnxProject } from "../../../src/solutionExplorer/parsers/slnxWriter.js";
import { parseSlnxFile } from "../../../src/solutionExplorer/parsers/slnxParser.js";
import { SolutionTreeNode } from "../../../src/solutionExplorer/parsers/slnParser.js";

/**
 * Nested as XML, like earlier versions of this extension wrote it (`dotnet` ignores FolderB).
 * App at root; FolderA holds Library and a nested FolderB; FolderB holds Nested.
 *   <Solution>
 *     <Project Path="App/App.csproj" />
 *     <Folder Name="/FolderA/">
 *       <Project Path="Library/Library.csproj" />
 *       <Folder Name="/FolderB/">
 *         <Project Path="Nested/Nested.csproj" />
 *       </Folder>
 *     </Folder>
 *   </Solution>
 */
function sampleSlnx(newline = "\n"): string {
  return [
    "<Solution>",
    '  <Project Path="App/App.csproj" />',
    '  <Folder Name="/FolderA/">',
    '    <Project Path="Library/Library.csproj" />',
    '    <Folder Name="/FolderB/">',
    '      <Project Path="Nested/Nested.csproj" />',
    "    </Folder>",
    "  </Folder>",
    "</Solution>",
  ].join(newline);
}

function findFolder(nodes: SolutionTreeNode[], name: string): Extract<SolutionTreeNode, { kind: "solutionFolder" }> | undefined {
  for (const node of nodes) {
    if (node.kind === "solutionFolder") {
      if (node.name === name) {
        return node;
      }
      const inner = findFolder(node.children, name);
      if (inner) {
        return inner;
      }
    }
  }
  return undefined;
}

function projectPaths(nodes: SolutionTreeNode[]): string[] {
  return nodes.filter((n): n is Extract<SolutionTreeNode, { kind: "project" }> => n.kind === "project").map((n) => n.relativePath);
}

describe("moveSlnxProject", () => {
  it("nests a root-level project under a folder", () => {
    const result = moveSlnxProject(sampleSlnx(), "App/App.csproj", "FolderA");
    const tree = parseSlnxFile(result);
    assert.equal(projectPaths(tree).includes("App/App.csproj"), false);
    assert.equal(projectPaths(findFolder(tree, "FolderA")!.children).includes("App/App.csproj"), true);
  });

  it("moves a nested project out to the solution root", () => {
    const result = moveSlnxProject(sampleSlnx(), "Library/Library.csproj", null);
    const tree = parseSlnxFile(result);
    assert.equal(projectPaths(tree).includes("Library/Library.csproj"), true);
    assert.equal(projectPaths(findFolder(tree, "FolderA")!.children).includes("Library/Library.csproj"), false);
  });

  it("moves a project from one folder into a deeper folder", () => {
    const result = moveSlnxProject(sampleSlnx(), "Library/Library.csproj", "FolderA/FolderB");
    const tree = parseSlnxFile(result);
    assert.equal(projectPaths(findFolder(tree, "FolderB")!.children).includes("Library/Library.csproj"), true);
  });
});

describe("moveSlnxProject keeps the project's element", () => {
  const app = (indent: string): string =>
    [
      `${indent}<Project Path="App/App.csproj" Type="C#" DisplayName="My App">`,
      `${indent}  <Platform Project="x64" />`,
      `${indent}  <Build Project="false" />`,
      `${indent}</Project>`,
      "",
    ].join("\n");
  const lib = '    <Project Path="Lib/Lib.csproj" />\n';

  it("with children and attributes, into a folder and back to the root", () => {
    const atRoot = `<Solution>\n  <Folder Name="/Libs/">\n${lib}  </Folder>\n${app("  ")}</Solution>\n`;
    const inFolder = `<Solution>\n  <Folder Name="/Libs/">\n${lib}${app("    ")}  </Folder>\n</Solution>\n`;

    assert.equal(moveSlnxProject(atRoot, "App/App.csproj", "Libs"), inFolder);
    assert.equal(moveSlnxProject(inFolder, "App/App.csproj", null), atRoot);
  });

  it("when the target folder is empty and written on one line", () => {
    const text = `<Solution>\n${app("  ")}  <Folder Name="/Libs/"></Folder>\n</Solution>\n`;

    assert.equal(
      moveSlnxProject(text, "App/App.csproj", "Libs"),
      `<Solution>\n  <Folder Name="/Libs/">\n${app("    ")}  </Folder>\n</Solution>\n`,
    );
  });

  it("and the BOM and mixed line endings of the file", () => {
    const text =
      '\uFEFF<Solution>\r\n  <Project Path="A.csproj">\n    <Build />\r\n  </Project>\n  <Project Path="B.csproj" />\n</Solution>\r\n';

    assert.equal(
      moveSlnxProject(text, "A.csproj", null),
      '\uFEFF<Solution>\r\n  <Project Path="B.csproj" />\n  <Project Path="A.csproj">\n    <Build />\r\n  </Project>\n</Solution>\r\n',
    );
  });

  it("and the build dependencies of other projects on it", () => {
    const web = '  <Project Path="Web/Web.csproj">\n    <BuildDependency Project="App/App.csproj" />\n  </Project>\n';

    assert.equal(
      moveSlnxProject(`<Solution>\n${app("  ")}${web}</Solution>\n`, "App/App.csproj", null),
      `<Solution>\n${web}${app("  ")}</Solution>\n`,
    );
  });

  it("where it is when the target folder is not found", () => {
    const text = `<Solution>\n${app("  ")}</Solution>\n`;

    assert.equal(moveSlnxProject(text, "App/App.csproj", "Missing"), text);
  });
});

describe("moveSlnxFolder", () => {
  it("moves a non-empty folder (with its subtree) to the solution root", () => {
    const result = moveSlnxFolder(sampleSlnx(), "FolderA/FolderB", null);
    const tree = parseSlnxFile(result);
    const folderB = findFolder(tree, "FolderB")!;
    // FolderB now sits at the root and still carries its Nested project.
    assert.equal(tree.some((n) => n.kind === "solutionFolder" && n.name === "FolderB"), true);
    assert.equal(projectPaths(folderB.children).includes("Nested/Nested.csproj"), true);
    // It is no longer inside FolderA.
    assert.equal(findFolder(findFolder(tree, "FolderA")!.children, "FolderB"), undefined);
  });

  it("throws when moving a folder into itself", () => {
    assert.throws(
      () => moveSlnxFolder(sampleSlnx(), "FolderA", "FolderA"),
      /itself or one of its descendants/,
    );
  });

  it("throws when moving a folder into one of its descendants", () => {
    assert.throws(
      () => moveSlnxFolder(sampleSlnx(), "FolderA", "FolderA/FolderB"),
      /itself or one of its descendants/,
    );
  });

  it("preserves CRLF line endings", () => {
    const result = moveSlnxFolder(sampleSlnx("\r\n"), "FolderA/FolderB", null);
    assert.equal(result.includes("\r\n"), true);
    assert.equal(/[^\r]\n/.test(result), false);
  });
});
