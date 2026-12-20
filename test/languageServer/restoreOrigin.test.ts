import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { foreignRestoreChoice, restoreOrigin } from "../../src/languageServer/restoreOrigin.js";

const exists =
  (...folders: string[]) =>
  (folder: string): boolean =>
    folders.includes(folder);

function assets(projectPath: string | undefined, ...packageFolders: string[]): unknown {
  return {
    packageFolders: Object.fromEntries(packageFolders.map((folder) => [folder, {}])),
    project: projectPath === undefined ? {} : { restore: { projectPath } },
  };
}

describe("restoreOrigin", () => {
  it("is here when the package folder exists and the project path is this one", () => {
    assert.deepEqual(
      restoreOrigin(assets("/w/App/App.csproj", "/home/me/.nuget/packages/"), "/w/App/App.csproj", exists("/home/me/.nuget/packages/"), "linux"),
      { kind: "here" },
    );
  });

  it("is elsewhere when a package folder does not exist (restored on the host, read in the container)", () => {
    assert.deepEqual(
      restoreOrigin(
        assets(undefined, "/var/home/me/.nuget/packages/"),
        "/workspaces/repo/App/App.csproj",
        exists("/home/vscode/.nuget/packages/"),
        "linux",
      ),
      { kind: "elsewhere", reason: "packageFolder", detail: "/var/home/me/.nuget/packages/" },
    );
  });

  it("is elsewhere when the project was restored under another path, even if its package folder exists", () => {
    assert.deepEqual(
      restoreOrigin(
        assets("/var/home/me/repo/App/App.csproj", "/home/vscode/.nuget/packages/"),
        "/workspaces/repo/App/App.csproj",
        exists("/home/vscode/.nuget/packages/"),
        "linux",
      ),
      { kind: "elsewhere", reason: "projectPath", detail: "/var/home/me/repo/App/App.csproj" },
    );
  });

  it("compares Windows paths without case and separator differences", () => {
    assert.deepEqual(
      restoreOrigin(assets("d:\\src\\App\\App.csproj", "C:\\pkgs\\"), "D:/src/App/App.csproj", exists("C:\\pkgs\\"), "win32"),
      { kind: "here" },
    );
  });

  it("compares POSIX paths with case", () => {
    assert.equal(restoreOrigin(assets("/w/app/App.csproj"), "/w/App/App.csproj", exists(), "linux").kind, "elsewhere");
  });

  it("checks every package folder, not just the first", () => {
    const result = restoreOrigin(assets("/w/A.csproj", "/a/", "/fallback/"), "/w/A.csproj", exists("/a/"), "linux");
    assert.deepEqual(result, { kind: "elsewhere", reason: "packageFolder", detail: "/fallback/" });
  });

  it("is unknown without an assets file, which the language server restores on its own", () => {
    assert.deepEqual(restoreOrigin(undefined, "/w/A.csproj", exists(), "linux"), { kind: "unknown" });
    assert.deepEqual(restoreOrigin("not json", "/w/A.csproj", exists(), "linux"), { kind: "unknown" });
  });

  it("is here for an assets file without package folders or project path", () => {
    assert.deepEqual(restoreOrigin({}, "/w/A.csproj", exists(), "linux"), { kind: "here" });
  });
});

describe("foreignRestoreChoice", () => {
  it("reads always and never, and anything else as ask", () => {
    assert.equal(foreignRestoreChoice("always"), "always");
    assert.equal(foreignRestoreChoice("never"), "never");
    assert.equal(foreignRestoreChoice("ask"), "ask");
    assert.equal(foreignRestoreChoice(undefined), "ask");
    assert.equal(foreignRestoreChoice(3), "ask");
  });
});
