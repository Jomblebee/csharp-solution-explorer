import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pickAssetsFile, resolveAssetsFilePath } from "../../../src/solutionExplorer/parsers/assetsLocation.js";

const HOST_PACKAGES = "/var/home/me/.nuget/packages/";
const CONTAINER_PACKAGES = "/home/vscode/.nuget/packages/";

function assets(projectPath: string, packageFolder: string): unknown {
  return { packageFolders: { [packageFolder]: {} }, project: { restore: { projectPath } } };
}

describe("pickAssetsFile", () => {
  const project = "/workspaces/repo/App/App.csproj";
  const inContainer = (folder: string): boolean => folder === CONTAINER_PACKAGES;
  const host = { path: "obj", assets: assets("/var/home/me/repo/App/App.csproj", HOST_PACKAGES), mtimeMs: 200 };
  const container = { path: "obj.devcontainer", assets: assets(project, CONTAINER_PACKAGES), mtimeMs: 100 };

  it("prefers the file written here over a newer one written elsewhere", () => {
    assert.equal(pickAssetsFile([host, container], project, inContainer, "linux"), "obj.devcontainer");
  });

  it("takes the newest when none was written here", () => {
    const old = { ...container, assets: undefined, mtimeMs: 50 };
    assert.equal(pickAssetsFile([old, host], project, inContainer, "linux"), "obj");
  });

  it("takes the newest among several written here", () => {
    const newer = { ...container, path: "obj", mtimeMs: 300 };
    assert.equal(pickAssetsFile([container, newer], project, inContainer, "linux"), "obj");
  });

  it("is undefined without candidates", () => {
    assert.equal(pickAssetsFile([], project, inContainer, "linux"), undefined);
  });
});

describe("resolveAssetsFilePath", () => {
  let dir: string;
  let project: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cse-assets-"));
    project = path.join(dir, "App.csproj");
    fs.writeFileSync(project, "<Project />");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function writeAssets(folder: string, content: unknown): string {
    const file = path.join(dir, folder, "project.assets.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(content));
    return file;
  }

  it("falls back to obj/project.assets.json when there is none", async () => {
    assert.equal(await resolveAssetsFilePath(project), path.join(dir, "obj", "project.assets.json"));
  });

  it("takes the only one, whatever its folder", async () => {
    const file = writeAssets("obj.devcontainer", {});
    assert.equal(await resolveAssetsFilePath(project), file);
  });

  it("takes the one whose project path and package folder fit this machine", async () => {
    writeAssets("obj", assets("/elsewhere/App/App.csproj", path.join(dir, "missing-packages")));
    const packages = path.join(dir, "packages");
    fs.mkdirSync(packages);
    const here = writeAssets("obj.devcontainer", assets(project, packages));
    assert.equal(await resolveAssetsFilePath(project), here);
  });

  it("ignores a bin.* folder", async () => {
    writeAssets("bin.devcontainer", {});
    assert.equal(await resolveAssetsFilePath(project), path.join(dir, "obj", "project.assets.json"));
  });
});
