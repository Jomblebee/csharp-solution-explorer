import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { checkFolder, checkProjectFolder, folderDeleteMessage, projectDeleteMessage } from "../../src/solutionExplorer/projectFolderCheck.js";

describe("checkProjectFolder", () => {
  let root: string;
  let app: string;

  const write = (relativePath: string): string => {
    const file = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "");
    return file;
  };
  const link = (target: string, relativePath: string): void =>
    fs.symlinkSync(target, path.join(root, relativePath), "junction");

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "project-folder-check-"));
    app = write("App/App.csproj");
    write("App/Program.cs");
    write("App/App.csproj.user");
    write("App/Properties/launchSettings.json");
    write("App/obj/App.csproj.nuget.g.props");
    write("App/.gitignore");
    write("Lib/Lib.csproj");
    write("All.sln");
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("finds nothing in a folder that only holds the project", async () => {
    assert.deepEqual(await checkProjectFolder(app, [root]), { foreign: [], unreadable: [] });
  });

  for (const file of [
    "Second.csproj",
    "Lib/Lib.fsproj",
    "a/b/c/Old.vbproj",
    "Native/Native.VCXPROJ",
    "build.proj",
    "App.sln",
    "sub/App.slnx",
    ".git/HEAD",
    "sub/.git",
    "bin/tools/Tool.csproj",
    "obj/Gen/Gen.csproj",
    "node_modules/pkg/Pkg.csproj",
    ".hidden/Hidden.csproj",
    "Copy/App.csproj",
  ]) {
    it(`finds ${file}`, async () => {
      write(`App/${file}`);
      const expected = file === ".git/HEAD" ? ".git" : file;
      assert.deepEqual(await checkProjectFolder(app, []), { foreign: [expected], unreadable: [] });
    });
  }

  it("finds the solution and the other projects of a project at the solution root", async () => {
    const atRoot = write("Root.csproj");
    const { foreign } = await checkProjectFolder(atRoot, []);
    assert.deepEqual(foreign, ["All.sln", "App/App.csproj", "Lib/Lib.csproj"]);
  });

  it("finds a workspace folder that is the project's folder or lies inside it", async () => {
    const inside = path.join(root, "App", "Properties");
    assert.deepEqual((await checkProjectFolder(app, [path.join(root, "App")])).foreign, ["workspace folder 'App'"]);
    assert.deepEqual((await checkProjectFolder(app, [root, inside])).foreign, ["workspace folder 'Properties'"]);
  });

  it("finds a workspace folder opened through a symlink", async () => {
    link(path.join(root, "App"), "Link");
    assert.deepEqual((await checkProjectFolder(app, [path.join(root, "Link")])).foreign, ["workspace folder 'Link'"]);
  });

  it("does not follow symlinks out of the folder", async () => {
    link(path.join(root, "Lib"), "App/LinkedLib");
    assert.deepEqual(await checkProjectFolder(app, []), { foreign: [], unreadable: [] });
  });

  it("reports a folder that cannot be read and still checks the others", async (t) => {
    write("App/locked/x.txt");
    write("App/z/Other.csproj");
    const locked = path.join(root, "App", "locked");
    const readdir = fs.promises.readdir;
    t.mock.method(fs.promises, "readdir", ((dir: string, options: never) =>
      dir === locked ? Promise.reject(new Error("EACCES")) : readdir(dir, options)) as never);
    assert.deepEqual(await checkProjectFolder(app, []), { foreign: ["z/Other.csproj"], unreadable: ["locked"] });
  });

  it("reports the project's own folder when that cannot be read", async () => {
    const { unreadable } = await checkProjectFolder(path.join(root, "Gone", "Gone.csproj"), []);
    assert.deepEqual(unreadable, ["."]);
  });

  it("recognises the project file when the solution writes it in another case", async (t) => {
    const otherCase = path.join(root, "App", "APP.csproj");
    if (!fs.existsSync(otherCase)) {
      t.skip("the file system is case-sensitive");
      return;
    }
    assert.deepEqual((await checkProjectFolder(otherCase, [])).foreign, []);
  });

  it("does not take a file for the missing project because it differs in case only", async (t) => {
    if (fs.existsSync(path.join(root, "App", "APP.csproj"))) {
      t.skip("the file system is not case-sensitive");
      return;
    }
    assert.deepEqual((await checkProjectFolder(path.join(root, "App", "APP.csproj"), [])).foreign, ["App.csproj"]);
  });
});

describe("checkFolder", () => {
  it("finds every project, solution and repository, and a workspace folder", async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "folder-check-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const file of ["src/App/App.csproj", "src/.git/HEAD", "src/All.slnx", "src/notes.txt"]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), "");
    }
    const folder = path.join(root, "src");
    assert.deepEqual((await checkFolder(folder, [root])).foreign, [".git", "All.slnx", "App/App.csproj"]);
    assert.deepEqual((await checkFolder(path.join(folder, "App"), [path.join(folder, "App")])).foreign, [
      "workspace folder 'App'",
      "App.csproj",
    ]);
  });
});

describe("folderDeleteMessage", () => {
  const message = (foreign: string[], unreadable: string[] = []): string =>
    folderDeleteMessage("Models", { foreign, unreadable });
  const start = "Delete 'Models'? The folder and everything in it will be moved to the trash.";

  it("is short for a plain folder", () => assert.equal(message([]), start));

  it("names a solution or repository in it", () =>
    assert.equal(message([".git", "All.sln"]), `${start} It contains: .git, All.sln.`));

  it("says that solution entries stay when a project is in it", () =>
    assert.equal(
      message(["App/App.csproj"]),
      `${start} It contains: App/App.csproj. Entries of deleted projects stay in the solution.`,
    ));

  it("counts the rest of a long list, and still notices its projects", () => {
    const names = Array.from({ length: 12 }, (_, i) => `${i}.sln`);
    assert.ok(message([...names, "z.csproj"]).includes("9.sln and 3 more. Entries of deleted projects stay"));
  });

  it("says that the folder could not be checked", () =>
    assert.equal(message([], ["locked"]), `${start} It could not be checked completely for projects and repositories.`));
});

describe("projectDeleteMessage", () => {
  const project = path.join("repo", "App", "App.csproj");

  it("says that the whole folder goes to the trash", () => {
    assert.equal(
      projectDeleteMessage("App", project, { foreign: [], unreadable: [] }),
      "Delete 'App'? The project's folder 'App' and everything in it will be moved to the trash.",
    );
  });

  it("names what else is in the folder: the first few, then a count", () => {
    const message = (foreign: string[]): string => projectDeleteMessage("App", project, { foreign, unreadable: [] });
    assert.equal(
      message(["App.sln"]),
      "Delete 'App'? Only 'App.csproj' will be moved to the trash. All other files stay, because the project's folder also contains: App.sln.",
    );
    assert.ok(message(["1", "2", "3"]).endsWith("contains: 1, 2, 3."));
    assert.ok(message(["1", "2", "3", "4", "5"]).endsWith("contains: 1, 2, 3 and 2 more."));
  });

  it("says that the folder could not be checked", () => {
    assert.equal(
      projectDeleteMessage("App", project, { foreign: [], unreadable: ["locked"] }),
      "Delete 'App'? Only 'App.csproj' will be moved to the trash. All other files stay, because the project's folder could not be checked completely.",
    );
  });
});
