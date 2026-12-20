// The fast up-to-date check decides whether F5 may skip `dotnet build`. A wrong "up to date" means
// debugging stale code, so most of these tests pin down the cases where it must refuse to skip.
// They run against real temp directories with real modification times.

import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  BuildSnapshot,
  BuildStamps,
  checkBuildFreshness,
  snapshotInputs,
  Unsnapshottable,
  MTIME_SLACK_MS,
  outsideReferencesIn,
  stripXmlComments,
  topmostDirectories,
} from "../../src/debug/buildFreshness.js";

let root: string;
/** The "last build started" stamp every test compares against. */
let buildStart: number;
const OLD = () => new Date(buildStart - 60_000);

function write(rel: string, content = ""): string {
  const full = path.join(root, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
  return full;
}

/** Snapshots of every project under `root`, as a successful build would have recorded them. */
let snapshots = new Map<string, BuildSnapshot | Unsnapshottable | undefined>();

/**
 * Backdates every file and directory under `root` to well before the build, then records what a
 * successful build at `buildStart` would have seen for every project file present.
 */
async function ageEverything(): Promise<void> {
  backdate(root);
  snapshots = new Map();
  for (const project of findProjects(root)) {
    snapshots.set(project, await snapshotInputs(project, buildStart));
  }
}

function findProjects(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      return findProjects(full);
    }
    return entry.name.endsWith(".csproj") ? [full] : [];
  });
}

/** The check, against the snapshot taken by the last `ageEverything()`. */
function fresh(project: string) {
  return checkBuildFreshness(project, snapshots.get(project));
}

function backdate(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      backdate(full);
    }
    if (!entry.isSymbolicLink()) {
      utimesSync(full, OLD(), OLD());
    }
  }
  utimesSync(dir, OLD(), OLD());
}

function touch(full: string, at = new Date(buildStart + 5_000)): void {
  utimesSync(full, at, at);
}

const APP = `<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
    <ProjectReference Include="..\\Lib\\Lib.csproj" />
    <PackageReference Include="Serilog" Version="$(SerilogVersion)" />
  </ItemGroup>
</Project>`;
const LIB = `<Project Sdk="Microsoft.NET.Sdk"></Project>`;

async function solution(): Promise<{ app: string; lib: string }> {
  const app = write("src/App/App.csproj", APP);
  write("src/App/Program.cs", "class P {}");
  const lib = write("src/Lib/Lib.csproj", LIB);
  write("src/Lib/Thing.cs", "class T {}");
  write("src/App/bin/Debug/net10.0/App.dll", "x");
  write("src/App/obj/project.assets.json", "{}");
  await ageEverything();
  return { app, lib };
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "cse-freshness-"));
  buildStart = Date.now() - 10_000;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("checkBuildFreshness", () => {
  it("is stale when no build was recorded", async () => {
    const { app } = await solution();
    const verdict = await checkBuildFreshness(app, undefined);
    assert.equal(verdict.kind, "stale");
  });

  it("is up to date when nothing changed since the build started", async () => {
    const { app } = await solution();
    const verdict = await fresh(app);
    assert.equal(verdict.kind, "upToDate");
    assert.equal(verdict.kind === "upToDate" && verdict.projects, 2);
  });

  it("is stale when a source file of the startup project changed", async () => {
    const { app } = await solution();
    touch(path.join(root, "src/App/Program.cs"));
    const verdict = await fresh(app);
    assert.equal(verdict.kind, "stale");
    assert.match(verdict.kind === "stale" ? verdict.reason : "", /Program\.cs/);
  });

  it("is stale when a file of a referenced project changed", async () => {
    const { app } = await solution();
    touch(path.join(root, "src/Lib/Thing.cs"));
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("is stale when a project file itself changed", async () => {
    const { app, lib } = await solution();
    touch(lib);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("is stale when a source file was deleted (only the directory timestamp moves)", async () => {
    const { app } = await solution();
    unlinkSync(path.join(root, "src/Lib/Thing.cs"));
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("is stale when a file was added in a subfolder", async () => {
    const { app } = await solution();
    mkdirSync(path.join(root, "src/App/Features"));
    await ageEverything();
    writeFileSync(path.join(root, "src/App/Features/New.cs"), "class N {}");
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("ignores changes in bin and obj", async () => {
    const { app } = await solution();
    touch(path.join(root, "src/App/bin/Debug/net10.0/App.dll"));
    touch(path.join(root, "src/App/obj/project.assets.json"));
    touch(path.join(root, "src/App/bin/Debug/net10.0"));
    assert.equal((await fresh(app)).kind, "upToDate");
  });

  it("ignores changes in per-environment build output (obj.devcontainer, bin.devcontainer)", async () => {
    const { app } = await solution();
    write("src/App/obj.devcontainer/project.assets.json", "{}");
    write("src/App/bin.devcontainer/Debug/net10.0/App.dll", "x");
    await ageEverything();
    touch(path.join(root, "src/App/obj.devcontainer/project.assets.json"));
    touch(path.join(root, "src/App/bin.devcontainer/Debug/net10.0/App.dll"));
    assert.equal((await fresh(app)).kind, "upToDate");
  });

  it("treats a file saved just before the build started as changed (slack)", async () => {
    const { app } = await solution();
    touch(path.join(root, "src/App/Program.cs"), new Date(buildStart - MTIME_SLACK_MS / 2));
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("is stale when an ancestor Directory.Build.props changed", async () => {
    const { app } = await solution();
    const props = write("Directory.Build.props", "<Project></Project>");
    await ageEverything();
    assert.equal((await fresh(app)).kind, "upToDate");
    touch(props);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("is stale when Directory.Packages.props or nuget.config changed", async () => {
    const { app } = await solution();
    const packages = write("src/Directory.Packages.props", "<Project></Project>");
    const nuget = write("NuGet.Config", "<configuration />");
    await ageEverything();
    assert.equal((await fresh(app)).kind, "upToDate");
    touch(nuget);
    assert.equal((await fresh(app)).kind, "stale");
    touch(nuget, OLD());
    touch(packages);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("follows an explicit include from outside the project directory", async () => {
    const shared = write("shared/Common.cs", "class C {}");
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><Compile Include="..\\..\\shared\\Common.cs" /></ItemGroup></Project>`,
    );
    await ageEverything();
    const app = path.join(root, "src/App/App.csproj");
    assert.equal((await fresh(app)).kind, "upToDate");
    touch(shared);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("walks the fixed part of a wildcard include from outside the project directory", async () => {
    const shared = write("shared/deep/Common.cs", "class C {}");
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><Compile Include="..\\..\\shared\\**\\*.cs" /></ItemGroup></Project>`,
    );
    await ageEverything();
    const app = path.join(root, "src/App/App.csproj");
    assert.equal((await fresh(app)).kind, "upToDate");
    touch(shared);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("resolves a property the project defines from its own directory", async () => {
    const asset = write("assets/logo.png", "png");
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk">
        <PropertyGroup><AssetsRoot>$(MSBuildThisFileDirectory)..\\..\\assets\\</AssetsRoot></PropertyGroup>
        <ItemGroup><Content Include="$(AssetsRoot)logo.png" /></ItemGroup>
      </Project>`,
    );
    await ageEverything();
    const app = path.join(root, "src/App/App.csproj");
    assert.equal((await fresh(app)).kind, "upToDate");
    touch(asset);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("does not treat generated files in the intermediate output as inputs", async () => {
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><Compile Include="$(IntermediateOutputPath)Keys.g.cs" /></ItemGroup></Project>`,
    );
    await ageEverything();
    assert.equal((await fresh(path.join(root, "src/App/App.csproj"))).kind, "upToDate");
  });

  it("refuses a property defined twice with different values", async () => {
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk">
        <PropertyGroup><Root>..\\..\\a\\</Root><Root Condition="'$(X)'=='1'">..\\..\\b\\</Root></PropertyGroup>
        <ItemGroup><Content Include="$(Root)x.json" /></ItemGroup>
      </Project>`,
    );
    await ageEverything();
    assert.equal((await fresh(path.join(root, "src/App/App.csproj"))).kind, "stale");
  });

  it("refuses an include built from an MSBuild property", async () => {
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><Content Include="$(SharedDir)\\config.json" /></ItemGroup></Project>`,
    );
    await ageEverything();
    const verdict = await fresh(path.join(root, "src/App/App.csproj"));
    assert.equal(verdict.kind, "stale");
    assert.match(verdict.kind === "stale" ? verdict.reason : "", /MSBuild property/);
  });

  it("refuses a project reference built from an MSBuild property", async () => {
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="$(Root)\\Lib\\Lib.csproj" /></ItemGroup></Project>`,
    );
    await ageEverything();
    assert.equal((await fresh(path.join(root, "src/App/App.csproj"))).kind, "stale");
  });

  it("is stale when a referenced project is missing", async () => {
    write("src/App/App.csproj", APP);
    await ageEverything();
    assert.equal((await fresh(path.join(root, "src/App/App.csproj"))).kind, "stale");
  });

  it("is stale for a symlinked directory it does not follow", async () => {
    const { app } = await solution();
    mkdirSync(path.join(root, "elsewhere"));
    symlinkSync(path.join(root, "elsewhere"), path.join(root, "src/App/Linked"));
    await ageEverything();
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("does not let an outside output path make every build stale", async () => {
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><BaseOutputPath>..\\..\\artifacts\\bin\\</BaseOutputPath><OutputPath>..\\..\\out\\App</OutputPath></PropertyGroup></Project>`,
    );
    write("out/App/App.dll", "x");
    await ageEverything();
    touch(path.join(root, "out/App/App.dll"));
    touch(path.join(root, "out/App"));
    assert.equal((await fresh(path.join(root, "src/App/App.csproj"))).kind, "upToDate");
  });
});

describe("checkBuildFreshness: what counts as input", () => {
  it("ignores log files and other runtime data the app writes into its project folder", async () => {
    const { app } = await solution();
    write("src/App/_Data/Logs/log-1.ndjson", "{}");
    await ageEverything();
    writeFileSync(path.join(root, "src/App/_Data/Logs/log-1.ndjson"), "{}\n{}");
    write("src/App/_Data/Logs/log-2.ndjson", "{}");
    write("src/App/app.db", "sqlite");
    assert.equal((await fresh(app)).kind, "upToDate");
  });

  it("counts a file a project item names, even with an unusual extension", async () => {
    write(
      "src/App/App.csproj",
      `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><None Update="_Data\\Messages\\**" CopyToOutputDirectory="PreserveNewest" /></ItemGroup></Project>`,
    );
    const messages = write("src/App/_Data/Messages/de.msg", "hallo");
    await ageEverything();
    const app = path.join(root, "src/App/App.csproj");
    assert.equal((await fresh(app)).kind, "upToDate");
    touch(messages);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("counts json and config files and everything under wwwroot", async () => {
    const { app } = await solution();
    const settings = write("src/App/appsettings.json", "{}");
    const image = write("src/App/wwwroot/img/logo.png", "png");
    await ageEverything();
    touch(settings);
    assert.equal((await fresh(app)).kind, "stale");
    touch(settings, OLD());
    touch(image);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("counts scoped CSS and collocated JS next to a Razor component", async () => {
    const { app } = await solution();
    const css = write("src/App/Pages/Grid.razor.css", ".a{}");
    const js = write("src/App/Pages/Grid.razor.js", "export {}");
    await ageEverything();
    touch(css);
    assert.equal((await fresh(app)).kind, "stale");
    touch(css, OLD());
    touch(js);
    assert.equal((await fresh(app)).kind, "stale");
  });

  it("notices a source file added with an old timestamp (copied in, mtime preserved)", async () => {
    const { app } = await solution();
    const copied = write("src/Lib/Copied.cs", "class C {}");
    touch(copied, OLD());
    const verdict = await fresh(app);
    assert.equal(verdict.kind, "stale");
    assert.match(verdict.kind === "stale" ? verdict.reason : "", /added/);
  });
});

describe("outsideReferencesIn", () => {
  const file = path.join("/repo", "src", "App", "App.csproj");

  it("returns nothing for a project that stays inside its directory", () => {
    const result = outsideReferencesIn(
      file,
      `<Project><ItemGroup><Compile Include="Sub\\*.cs" /><None Update="appsettings.json" /></ItemGroup></Project>`,
    );
    assert.deepEqual(result, { files: [], softFiles: [], dirs: [], patterns: ["Sub/*.cs", "appsettings.json"] });
  });

  it("accepts the standard GetPathOfFileAbove chain import", () => {
    const result = outsideReferencesIn(
      path.join("/repo", "src", "Directory.Build.props"),
      `<Project><Import Project="$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))" /></Project>`,
    );
    assert.deepEqual(result, { files: [], softFiles: [], dirs: [], patterns: [] });
  });

  it("resolves $(MSBuildThisFileDirectory) relative to the file", () => {
    const result = outsideReferencesIn(
      file,
      `<Project><ItemGroup><AdditionalFiles Include="$(MSBuildThisFileDirectory)..\\stylecop.json" /></ItemGroup></Project>`,
    );
    assert.deepEqual(result, { files: [path.join("/repo", "src", "stylecop.json")], softFiles: [], dirs: [], patterns: [] });
  });

  it("treats path-valued properties as soft inputs", () => {
    const result = outsideReferencesIn(
      file,
      `<Project><PropertyGroup><ApplicationIcon>..\\..\\assets\\app.ico</ApplicationIcon></PropertyGroup></Project>`,
    );
    assert.deepEqual(result, { files: [], softFiles: [path.join("/repo", "assets", "app.ico")], dirs: [], patterns: [] });
  });

  it("ignores package, framework and using items", () => {
    const result = outsideReferencesIn(
      file,
      `<Project><ItemGroup><PackageReference Include="$(Foo)" /><Using Include="System.Text" /><FrameworkReference Include="Microsoft.AspNetCore.App" /></ItemGroup></Project>`,
    );
    assert.deepEqual(result, { files: [], softFiles: [], dirs: [], patterns: [] });
  });

  it("ignores commented-out elements", () => {
    const result = outsideReferencesIn(file, `<Project><!-- <Compile Include="$(X)\\a.cs" /> --></Project>`);
    assert.deepEqual(result, { files: [], softFiles: [], dirs: [], patterns: [] });
  });
});

describe("stripXmlComments", () => {
  it("removes every comment", () => {
    assert.equal(stripXmlComments("<a><!-- x --><b/><!--\ny\n--></a>"), "<a><b/></a>");
  });

  it("leaves no comment behind that removing another one formed", () => {
    assert.equal(stripXmlComments("<!<!-- x -->-- y -->z"), "z");
  });
});

describe("topmostDirectories", () => {
  it("drops nested and duplicate directories", () => {
    assert.deepEqual(topmostDirectories(["/r/a/b", "/r/a", "/r/c", "/r/a", "/r/ab"]), ["/r/a", "/r/c", "/r/ab"]);
  });
});

describe("BuildStamps", () => {
  it("keeps configurations and frameworks apart", () => {
    const stamps = new BuildStamps();
    const snapshot = { startedMs: 100, inputs: ["/r/a.cs"] };
    stamps.record("/r/App.csproj", "Debug", undefined, snapshot);
    assert.equal(stamps.get("/r/App.csproj", "Debug", undefined), snapshot);
    assert.equal(stamps.get("/r/App.csproj", "Release", undefined), undefined);
    assert.equal(stamps.get("/r/App.csproj", "Debug", "net9.0"), undefined);
    stamps.clear();
    assert.equal(stamps.get("/r/App.csproj", "Debug", undefined), undefined);
  });
});
