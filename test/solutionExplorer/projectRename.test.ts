import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  applyProjectRename,
  planProjectRename,
  ProjectRenameOptions,
  RenameFs,
} from "../../src/solutionExplorer/projectRename.js";

const BOM = "\uFEFF";
const GUID = "{11111111-1111-1111-1111-111111111111}";
const project = (...references: string[]): string =>
  `<Project Sdk="Microsoft.NET.Sdk">\r\n  <ItemGroup>\r\n${references
    .map((include) => `    <ProjectReference Include="${include}" />\r\n`)
    .join("")}  </ItemGroup>\r\n</Project>\r\n`;
const slnx = (...projects: string[]): string =>
  `<Solution>\n${projects.map((file) => `  <Project Path="${file}" />\n`).join("")}</Solution>\n`;

const nodeFs: RenameFs = {
  rename: (from, to) => fs.promises.rename(from, to),
  write: (file, bytes) => fs.promises.writeFile(file, bytes),
};

describe("project rename", () => {
  let root: string;

  const at = (relativePath: string): string => path.join(root, ...relativePath.split("/"));
  const write = (relativePath: string, text: string): void => {
    fs.mkdirSync(path.dirname(at(relativePath)), { recursive: true });
    fs.writeFileSync(at(relativePath), text);
  };
  /** Every file with its content; the paths use "/". */
  const files = (): Record<string, string> =>
    Object.fromEntries(
      fs
        .readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name))
        .sort()
        .map((file) => [path.relative(root, file).split(path.sep).join("/"), fs.readFileSync(file, "utf8")]),
    );
  const options = (changes: Partial<ProjectRenameOptions> = {}): ProjectRenameOptions => ({
    projectFile: at("src/Old/Old.csproj"),
    displayName: "Old",
    newName: "New",
    solution: { file: at("All.slnx"), entry: "src/Old/Old.csproj" },
    projects: ["src/Old/Old.csproj", "src/App/App.csproj", "src/Lib/Lib.csproj"].map(at),
    workspaceFolders: [root],
    ...changes,
  });
  const rename = async (changes: Partial<ProjectRenameOptions> = {}, renameFs = nodeFs): Promise<void> =>
    applyProjectRename(await planProjectRename(options(changes)), renameFs);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "project-rename-"));
    write("All.slnx", slnx("src/Old/Old.csproj", "src/App/App.csproj", "src/Lib/Lib.csproj"));
    write("src/Old/Old.csproj", project("..\\Lib\\Lib.csproj"));
    write("src/Old/Class1.cs", "class Class1;");
    write("src/App/App.csproj", BOM + project("..\\Old\\Old.csproj", "..\\Lib\\Lib.csproj"));
    write("src/Lib/Lib.csproj", project());
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("renames folder and file and updates the solution and the references, and nothing else", async () => {
    await rename();
    assert.deepEqual(files(), {
      "All.slnx": slnx("src/New/New.csproj", "src/App/App.csproj", "src/Lib/Lib.csproj"),
      "src/App/App.csproj": BOM + project("..\\New\\New.csproj", "..\\Lib\\Lib.csproj"),
      "src/Lib/Lib.csproj": project(),
      "src/New/Class1.cs": "class Class1;",
      "src/New/New.csproj": project("..\\Lib\\Lib.csproj"),
    });
  });

  for (const slash of ["\\", "/"]) {
    it(`keeps "${slash}", the byte order mark and the line endings of a .sln`, async () => {
      const sln = (name: string): string =>
        `${BOM}\r\nMicrosoft Visual Studio Solution File, Format Version 12.00\r\n` +
        `Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "${name}", "src${slash}${name}${slash}${name}.csproj", "${GUID}"\r\nEndProject\r\nGlobal\r\nEndGlobal\r\n`;
      write("All.sln", sln("Old"));
      await rename({ solution: { file: at("All.sln"), entry: GUID } });
      assert.equal(files()["All.sln"], sln("New"));
    });
  }

  it("works without a solution and keeps the kind of project", async () => {
    write("fs/Fun/Fun.fsproj", project("..\\Fun\\Fun.fsproj"));
    await rename({ projectFile: at("fs/Fun/Fun.fsproj"), displayName: "Fun", newName: "Joy", solution: undefined, projects: [] });
    assert.equal(files()["fs/Joy/Joy.fsproj"], project("..\\Joy\\Joy.fsproj"));
  });

  it("renames only the file when the folder has another name", async () => {
    write("src/Tools/Old.csproj", project());
    const before = files();
    await rename({ projectFile: at("src/Tools/Old.csproj"), solution: undefined });
    const { "src/Tools/Old.csproj": content, ...rest } = before;
    assert.deepEqual(files(), { ...rest, "src/Tools/New.csproj": content });
  });

  it("renames only the file when the folder holds another project", async () => {
    write("src/Old/Tests/Old.Tests.csproj", project("..\\Old.csproj"));
    const plan = await planProjectRename(options({ projects: [...options().projects, at("src/Old/Tests/Old.Tests.csproj")] }));
    assert.deepEqual(plan.sharedFolder?.foreign, ["Tests/Old.Tests.csproj"]);
    await applyProjectRename(plan, nodeFs);
    const after = files();
    assert.equal(after["src/Old/New.csproj"], project("..\\Lib\\Lib.csproj"));
    assert.equal(after["src/Old/Tests/Old.Tests.csproj"], project("..\\New.csproj"));
    assert.equal(after["src/App/App.csproj"], BOM + project("..\\Old\\New.csproj", "..\\Lib\\Lib.csproj"));
    assert.equal(after["All.slnx"], slnx("src/Old/New.csproj", "src/App/App.csproj", "src/Lib/Lib.csproj"));
  });

  it("changes only the case of the name", async () => {
    await rename({ newName: "OLD" });
    assert.deepEqual(fs.readdirSync(at("src")).sort(), ["App", "Lib", "OLD"]);
    assert.deepEqual(fs.readdirSync(at("src/OLD")).sort(), ["Class1.cs", "OLD.csproj"]);
  });

  describe("refuses before it changes anything", () => {
    const refuses = async (changes: Partial<ProjectRenameOptions>, message: RegExp): Promise<void> => {
      const before = files();
      await assert.rejects(planProjectRename(options(changes)), message);
      assert.deepEqual(files(), before);
    };

    it("a name that a sibling folder has", () => refuses({ newName: "App" }, /'App' already exists/));

    it("a name that another project file in the folder has", async () => {
      write("src/Old/New.csproj", project());
      await refuses({}, /'New\.csproj' already exists/);
    });

    it("a name that another project in the same solution folder has", async () => {
      write("All.slnx", slnx("src/Old/Old.csproj", "elsewhere/New.csproj"));
      await refuses({}, /already has a project 'New'/);
    });

    it("a solution without the project", () =>
      refuses({ solution: { file: at("All.slnx"), entry: "gone/Old.csproj" } }, /not found in 'All\.slnx'/));

    it("a project that cannot be read", () => refuses({ projects: [at("src/Gone/Gone.csproj")] }, /ENOENT/));

    for (const newName of ["a/b", "a\\b", "..", "New.", " New", "R&D", "$(X)", "a;b", 'a"b', "100%"]) {
      it(`the name ${newName}`, () => refuses({ newName }, /project name/));
    }
  });

  describe("undoes what it did when a step fails", () => {
    /** Lets the step with this number fail, before or after it did its work. */
    const failing = (failAt: number, afterwards: boolean): RenameFs => {
      let step = 0;
      const run = async (work: () => Promise<void>): Promise<void> => {
        const fails = ++step === failAt;
        if (!fails || afterwards) {
          await work();
        }
        if (fails) {
          throw new Error("disk full");
        }
      };
      return {
        rename: (from, to) => run(() => nodeFs.rename(from, to)),
        write: (file, bytes) => run(() => nodeFs.write(file, bytes)),
      };
    };

    for (const step of [1, 2, 3, 4]) {
      it(`step ${step}`, async () => {
        const before = files();
        await assert.rejects(rename({}, failing(step, false)), /disk full/);
        assert.deepEqual(files(), before);
      });
    }

    it("a write that fails half-way", async () => {
      const before = files();
      await assert.rejects(rename({}, failing(4, true)), /disk full/);
      assert.deepEqual(files(), before);
    });

    it("says so when that fails too", async () => {
      const broken: RenameFs = { ...nodeFs, write: () => Promise.reject(new Error("disk full")) };
      let renames = 0;
      broken.rename = (from, to) => (++renames > 2 ? Promise.reject(new Error("locked")) : nodeFs.rename(from, to));
      await assert.rejects(rename({}, broken), /disk full.*rollback also failed.*locked/);
    });
  });
});
