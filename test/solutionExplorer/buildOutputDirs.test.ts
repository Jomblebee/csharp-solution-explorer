import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isBuildOutputDirName, isIntermediateDirName } from "../../src/solutionExplorer/buildOutputDirs.js";

describe("isBuildOutputDirName", () => {
  it("matches bin and obj and their per-environment variants, in any casing", () => {
    for (const name of ["bin", "obj", "Bin", "OBJ", "bin.devcontainer", "obj.devcontainer", "obj.ci"]) {
      assert.equal(isBuildOutputDirName(name), true, name);
    }
  });

  it("leaves other names alone", () => {
    for (const name of ["binaries", "objects", "bin.", "obj.", "src", "Robin", "my.obj"]) {
      assert.equal(isBuildOutputDirName(name), false, name);
    }
  });
});

describe("isIntermediateDirName", () => {
  it("matches obj and obj.<suffix> only", () => {
    assert.equal(isIntermediateDirName("obj"), true);
    assert.equal(isIntermediateDirName("obj.devcontainer"), true);
    assert.equal(isIntermediateDirName("bin.devcontainer"), false);
    assert.equal(isIntermediateDirName("objects"), false);
  });
});
