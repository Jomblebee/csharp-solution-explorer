// Solution folders as `dotnet` writes them: flat <Folder> elements whose Name is the whole path.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addSlnxFolderEntry,
  addSlnxProjectEntry,
  moveSlnxFolder,
  moveSlnxProject,
  removeSlnxFolderEntry,
  renameSlnxFolderEntry,
  renameSlnxProjectEntry,
} from "../../../src/solutionExplorer/parsers/slnxWriter.js";

const project = (name: string, indent = "    "): string => `${indent}<Project Path="${name}/${name}.csproj" />\n`;
const folder = (path: string, content = ""): string => `  <Folder Name="${path}">\n${content}  </Folder>\n`;
const solution = (...content: string[]): string => `<Solution>\n${content.join("")}</Solution>\n`;

const README = '    <File Path="README.md" />\n';
const CORE = folder("/src/core/", project("Core"));
const TESTS = folder("/tests/", README + project("Tests"));
const UNIT = folder("/tests/unit/", project("Unit"));
const WEB = project("Web", "  ");
const NESTED = solution(folder("/src/", project("App")), CORE, "  <!-- /tests/ -->\n", TESTS, UNIT, WEB);

/** The text with every `from` replaced; fails when there is none. */
function replaced(text: string, from: string, to: string): string {
  assert.ok(text.includes(from), `not in the text: ${from}`);
  return text.replaceAll(from, to);
}

describe("projects in a folder named by its path", () => {
  it("are moved into it", () => {
    assert.equal(
      moveSlnxProject(NESTED, "Web/Web.csproj", "src/core"),
      replaced(replaced(NESTED, WEB, ""), CORE, folder("/src/core/", project("Core") + project("Web"))),
    );
  });

  it("are added to it", () => {
    assert.equal(
      addSlnxProjectEntry(NESTED, "New/New.csproj", "src/core"),
      replaced(NESTED, CORE, folder("/src/core/", project("Core") + project("New"))),
    );
  });

  it("go to the right one of two folders with the same last segment", () => {
    const a = folder("/a/core/", project("A"));
    const b = folder("/b/core/", project("B"));

    assert.equal(
      addSlnxProjectEntry(solution(a, b), "New/New.csproj", "b/core"),
      solution(a, folder("/b/core/", project("B") + project("New"))),
    );
    assert.equal(addSlnxProjectEntry(solution(a, b), "New/New.csproj", "core"), solution(a, b));
  });

  it("create the element of a parent that only exists in the paths of its subfolders", () => {
    assert.equal(moveSlnxProject(solution(CORE, WEB), "Web/Web.csproj", "src"), solution(CORE, folder("/src/", project("Web"))));
  });
});

describe("a folder written on one line", () => {
  const added = (line: string): string => addSlnxProjectEntry(solution(`  ${line}\n`), "New/New.csproj", "x");

  it("keeps its content", () => {
    assert.equal(
      added('<Folder Name="/x/"><!-- a > b --><Project Path="App/App.csproj" /></Folder>'),
      solution('  <Folder Name="/x/">\n    <!-- a > b --><Project Path="App/App.csproj" />\n', project("New"), "  </Folder>\n"),
    );
  });

  it("is opened when it is empty or self-closing", () => {
    const expected = solution(folder("/x/", project("New")));

    assert.equal(added('<Folder Name="/x/"></Folder>'), expected);
    assert.equal(added('<Folder Name="/x/" />'), expected);
    assert.equal(added('<Folder Name="/x/"/>'), expected);
  });

  it("keeps content whose last line also has the closing tag", () => {
    assert.equal(
      added('<Folder Name="/x/">\n    <Project Path="App/App.csproj" /></Folder>'),
      solution(folder("/x/", project("App") + project("New"))),
    );
  });

  it("works when the whole solution is one line", () => {
    assert.equal(
      addSlnxProjectEntry('<Solution><Project Path="App/App.csproj" /></Solution>', "New/New.csproj"),
      `<Solution>\n${project("App", "  ")}${project("New", "  ")}</Solution>`,
    );
  });

  it("uses the file's line endings and indentation", () => {
    assert.equal(
      addSlnxProjectEntry('<Solution>\r\n\t<Folder Name="/x/" />\r\n</Solution>', "New/New.csproj", "x"),
      '<Solution>\r\n\t<Folder Name="/x/">\r\n\t\t<Project Path="New/New.csproj" />\r\n\t</Folder>\r\n</Solution>',
    );
  });
});

describe("moveSlnxFolder", () => {
  it("into another folder renames the paths of the folder and its subfolders", () => {
    assert.equal(
      moveSlnxFolder(NESTED, "tests", "src"),
      replaced(replaced(NESTED, '"/tests/"', '"/src/tests/"'), '"/tests/unit/"', '"/src/tests/unit/"'),
    );
  });

  it("back to the root restores the file", () => {
    assert.equal(moveSlnxFolder(moveSlnxFolder(NESTED, "tests", "src"), "src/tests", null), NESTED);
  });

  it("moves a folder that only exists in the paths of its subfolders, and into one", () => {
    const text = solution(CORE, UNIT);

    assert.equal(moveSlnxFolder(text, "tests", "src"), replaced(text, "/tests/unit/", "/src/tests/unit/"));
  });

  it("changes nothing when the folder is already there, or the target does not exist", () => {
    assert.equal(moveSlnxFolder(NESTED, "src/core", "src"), NESTED);
    assert.equal(moveSlnxFolder(NESTED, "src/core", "missing"), NESTED);
  });

  it("rejects a descendant and a folder name that is taken there", () => {
    assert.throws(() => moveSlnxFolder(NESTED, "src", "src/core"), /itself or one of its descendants/);
    // "srcs" only starts like "src".
    assert.doesNotThrow(() => moveSlnxFolder(solution(folder("/src/"), folder("/srcs/")), "src", "srcs"));
    assert.throws(() => moveSlnxFolder(solution(CORE, folder("/Core/")), "src/core", null), /already has a folder/);
  });
});

describe("renameSlnxFolderEntry", () => {
  it("renames a nested folder", () => {
    assert.equal(renameSlnxFolderEntry(NESTED, "src/core", "base"), replaced(NESTED, '"/src/core/"', '"/src/base/"'));
  });

  it("renames the paths of the subfolders too", () => {
    assert.equal(
      renameSlnxFolderEntry(NESTED, "src", "source"),
      replaced(replaced(NESTED, '"/src/"', '"/source/"'), '"/src/core/"', '"/source/core/"'),
    );
  });

  it("renames only the folder with this full path", () => {
    const text = solution(folder("/a/core/"), folder("/b/core/"), folder("/core/"));

    assert.equal(renameSlnxFolderEntry(text, "b/core", "x"), replaced(text, "/b/core/", "/b/x/"));
    assert.equal(renameSlnxFolderEntry(text, "core", "x"), replaced(text, '"/core/"', '"/x/"'));
  });

  it("rejects a name that is taken, but allows another letter case", () => {
    assert.throws(() => renameSlnxFolderEntry(NESTED, "src", "Tests"), /already has a folder/);
    assert.equal(renameSlnxFolderEntry(NESTED, "src/core", "Core"), replaced(NESTED, "/src/core/", "/src/Core/"));
  });

  it("escapes the new name", () => {
    assert.equal(renameSlnxFolderEntry(solution(folder("/x/")), "x", "R&D"), solution(folder("/R&amp;D/")));
  });
});

describe("removeSlnxFolderEntry", () => {
  it("removes a nested folder and nothing else", () => {
    assert.equal(removeSlnxFolderEntry(NESTED, "src/core"), replaced(NESTED, CORE, ""));
  });

  it("removes the subfolders too", () => {
    assert.equal(removeSlnxFolderEntry(NESTED, "tests"), replaced(replaced(NESTED, TESTS, ""), UNIT, ""));
  });

  it("removes build dependencies on the projects it removed", () => {
    const web = (dependencies: string): string => `  <Project Path="Web/Web.csproj">\n${dependencies}  </Project>\n`;
    const onApp = '    <BuildDependency Project="App/App.csproj" />\n';
    const onCore = '    <BuildDependency Project="Core/Core.csproj" />\n';

    assert.equal(
      removeSlnxFolderEntry(solution(folder("/src/", project("App")), CORE, web(onApp + onCore)), "src/core"),
      solution(folder("/src/", project("App")), web(onApp)),
    );
  });

  it("keeps other elements on the same line", () => {
    assert.equal(
      removeSlnxFolderEntry('<Solution><Folder Name="/x/" /><Project Path="A.csproj" /></Solution>', "x"),
      '<Solution><Project Path="A.csproj" /></Solution>',
    );
  });
});

describe("addSlnxFolderEntry", () => {
  it("writes the whole path of a folder below another", () => {
    assert.equal(
      addSlnxFolderEntry(NESTED, "new", "src/core"),
      replaced(NESTED, "</Solution>", '  <Folder Name="/src/core/new/"></Folder>\n</Solution>'),
    );
  });

  it("rejects a folder that exists, unless only the paths of its subfolders name it", () => {
    assert.throws(() => addSlnxFolderEntry(NESTED, "Core", "src"), /already has a folder/);
    assert.equal(addSlnxFolderEntry(solution(CORE), "src"), solution(CORE, '  <Folder Name="/src/"></Folder>\n'));
  });
});

describe("folders nested as XML by an earlier version", () => {
  const LEGACY = `<Solution>
  <Folder Name="/src/">
    <Project Path="App/App.csproj" />
    <!-- kept -->
    <Folder Name="/core/">
      <File Path="README.md" />
      <Folder Name="/deep/">
        <Project Path="Deep/Deep.csproj">
          <Build Project="false" />
        </Project>
      </Folder>
      <Project Path="Core/Core.csproj" />
    </Folder>
    <Folder Name="/empty/"></Folder>
  </Folder>
  <Project Path="Web/Web.csproj" />
</Solution>
`;
  const deep = '    <Project Path="Deep/Deep.csproj">\n      <Build Project="false" />\n    </Project>\n';
  const flat = (core: string): string =>
    solution(
      folder("/src/", `${project("App")}    <!-- kept -->\n`),
      folder(`/src/${core}/`, README + project("Core")),
      folder(`/src/${core}/deep/`, deep),
      '  <Folder Name="/src/empty/"></Folder>\n',
      WEB,
    );

  it("become flat when a folder is edited, with all their content", () => {
    assert.equal(renameSlnxFolderEntry(LEGACY, "src/core", "base"), flat("base"));
    assert.equal(renameSlnxFolderEntry(LEGACY.replaceAll("\n", "\r\n"), "src/core", "base"), flat("base").replaceAll("\n", "\r\n"));
  });

  it("stay as they are when nothing is found to edit", () => {
    assert.equal(renameSlnxFolderEntry(LEGACY, "core", "base"), LEGACY);
    assert.equal(removeSlnxFolderEntry(LEGACY, "deep"), LEGACY);
    assert.equal(moveSlnxFolder(LEGACY, "core", null), LEGACY);
    assert.equal(moveSlnxProject(LEGACY, "Web/Web.csproj", "core"), LEGACY);
  });

  it("are merged with a flat folder of the same path, without adding a project twice", () => {
    const text = solution(
      '  <Folder Name="/src/">\n    <Folder Name="/core/">\n  ',
      project("Core"),
      "  ",
      project("Other"),
      "    </Folder>\n  </Folder>\n",
      CORE,
    );

    assert.equal(
      addSlnxProjectEntry(text, "New/New.csproj", "src/core"),
      solution(folder("/src/"), folder("/src/core/", project("Core") + project("Other") + project("New"))),
    );
  });

  it("are read on one line too", () => {
    assert.equal(
      renameSlnxFolderEntry('<Solution><Folder Name="/a/"><Folder Name="/b/"><Project Path="A.csproj" /></Folder></Folder></Solution>', "a", "x"),
      '<Solution><Folder Name="/x/"></Folder>\n<Folder Name="/x/b/"><Project Path="A.csproj" /></Folder></Solution>',
    );
  });
});

describe("renameSlnxProjectEntry", () => {
  it("renames build dependencies on the project, but nothing in comments", () => {
    const comment = '  <!-- <Project Path="App/App.csproj" /> -->\n';
    const text = (app: string, dependency: string): string =>
      `<Solution>\r\n${comment}  <Project Path="Web/Web.csproj"><BuildDependency Project="${dependency}" /></Project>\n  <Project Type="C#" Path="${app}" />\r\n</Solution>`;

    assert.equal(
      renameSlnxProjectEntry(text("App/App.csproj", "app\\App.csproj"), "App/App.csproj", "New/New.csproj"),
      text("New/New.csproj", "New/New.csproj"),
    );
  });
});
