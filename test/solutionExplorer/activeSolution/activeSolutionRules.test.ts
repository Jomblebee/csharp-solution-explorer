import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import {
  fromStoredSolution,
  resolveActiveSolution,
  resolveConfiguredSolution,
  toStoredSolution,
  type FolderRef,
} from "../../../src/solutionExplorer/activeSolution/activeSolutionRules.js";

const ws = path.join(path.sep, "work", "App");
const at = (...parts: string[]): string => path.join(ws, ...parts);
const existing = (...files: string[]) => {
  const set = new Set(files);
  return (file: string): boolean => set.has(file);
};

describe("resolveActiveSolution", () => {
  const app = at("App.slnx");
  const nested = at("Nested", "Nested.slnx");

  it("no solution: none", () => {
    assert.deepEqual(resolveActiveSolution({ candidates: [], exists: existing() }), { kind: "none" });
  });

  it("exactly one solution: loads it directly", () => {
    assert.deepEqual(resolveActiveSolution({ candidates: [app], exists: existing(app) }), {
      kind: "active",
      solution: app,
      reason: "only",
    });
  });

  it("two solutions, nothing remembered: the user chooses", () => {
    assert.deepEqual(resolveActiveSolution({ candidates: [app, nested], exists: existing(app, nested) }), {
      kind: "choose",
      candidates: [app, nested],
    });
  });

  it("two solutions, one remembered: the remembered one", () => {
    const result = resolveActiveSolution({ candidates: [app, nested], remembered: nested, exists: existing(app, nested) });
    assert.deepEqual(result, { kind: "active", solution: nested, reason: "remembered" });
  });

  it("the remembered solution was deleted: falls back to the next rule", () => {
    assert.deepEqual(resolveActiveSolution({ candidates: [app, nested], remembered: at("Gone.sln"), exists: existing(app, nested) }), {
      kind: "choose",
      candidates: [app, nested],
    });
    assert.deepEqual(resolveActiveSolution({ candidates: [app], remembered: at("Gone.sln"), exists: existing(app) }), {
      kind: "active",
      solution: app,
      reason: "only",
    });
  });

  it("the setting names the default when nothing is remembered", () => {
    const result = resolveActiveSolution({ candidates: [app, nested], configured: app, exists: existing(app, nested) });
    assert.deepEqual(result, { kind: "active", solution: app, reason: "setting" });
  });

  it("the remembered choice beats the setting", () => {
    const result = resolveActiveSolution({ candidates: [app, nested], remembered: nested, configured: app, exists: existing(app, nested) });
    assert.deepEqual(result, { kind: "active", solution: nested, reason: "remembered" });
  });

  it("a setting that points nowhere is ignored", () => {
    const result = resolveActiveSolution({ candidates: [app, nested], configured: at("Typo.slnx"), exists: existing(app, nested) });
    assert.equal(result.kind, "choose");
  });

  it("a remembered solution outside the candidates (picked with Browse…) still counts", () => {
    const ignored = at("artifacts", "Old", "Old.sln");
    const result = resolveActiveSolution({ candidates: [app, nested], remembered: ignored, exists: existing(app, nested, ignored) });
    assert.deepEqual(result, { kind: "active", solution: ignored, reason: "remembered" });
  });
});

describe("stored solutions", () => {
  const folders: FolderRef[] = [{ name: "App", fsPath: ws }];

  it("stores a path relative to its folder, with forward slashes", () => {
    assert.deepEqual(toStoredSolution(at("Nested", "Nested.slnx"), folders), { folder: "App", path: "Nested/Nested.slnx" });
  });

  it("finds the same file again in a dev container that mounts the folder elsewhere", () => {
    const stored = toStoredSolution(at("Nested", "Nested.slnx"), folders);
    const container: FolderRef[] = [{ name: "App", fsPath: path.join(path.sep, "workspaces", "App") }];
    assert.equal(fromStoredSolution(stored, container), path.join(path.sep, "workspaces", "App", "Nested", "Nested.slnx"));
  });

  it("uses the deepest folder in a multi-root workspace and survives a reordering", () => {
    const lib = path.join(ws, "lib");
    const multi: FolderRef[] = [
      { name: "App", fsPath: ws },
      { name: "lib", fsPath: lib },
    ];
    const stored = toStoredSolution(path.join(lib, "Lib.sln"), multi);
    assert.deepEqual(stored, { folder: "lib", path: "Lib.sln" });
    assert.equal(fromStoredSolution(stored, [...multi].reverse()), path.join(lib, "Lib.sln"));
  });

  it("keeps an absolute path for a solution outside every folder", () => {
    const outside = path.join(path.sep, "elsewhere", "Other.sln");
    const stored = toStoredSolution(outside, folders);
    assert.deepEqual(stored, { absolute: outside });
    assert.equal(fromStoredSolution(stored, folders), outside);
  });

  it("takes a single folder even when it was renamed (a clone into another directory)", () => {
    const renamed: FolderRef[] = [{ name: "App-clone", fsPath: path.join(path.sep, "work", "App-clone") }];
    assert.equal(fromStoredSolution({ folder: "App", path: "App.slnx" }, renamed), path.join(path.sep, "work", "App-clone", "App.slnx"));
  });

  it("gives nothing for an unknown folder in a multi-root workspace or for garbage", () => {
    const multi: FolderRef[] = [
      { name: "A", fsPath: path.join(path.sep, "a") },
      { name: "B", fsPath: path.join(path.sep, "b") },
    ];
    assert.equal(fromStoredSolution({ folder: "C", path: "C.sln" }, multi), undefined);
    for (const garbage of [undefined, null, "App.slnx", 42, {}, { folder: "App" }, { path: "" }]) {
      assert.equal(fromStoredSolution(garbage, folders), undefined, JSON.stringify(garbage));
    }
  });
});

describe("resolveConfiguredSolution", () => {
  const folders: FolderRef[] = [{ name: "App", fsPath: ws }];

  it("takes a relative path against the first folder and keeps an absolute one", () => {
    assert.equal(resolveConfiguredSolution("App.slnx", folders), at("App.slnx"));
    assert.equal(resolveConfiguredSolution("  sub/X.sln ", folders), at("sub", "X.sln"));
    const absolute = path.join(path.sep, "elsewhere", "X.sln");
    assert.equal(resolveConfiguredSolution(absolute, folders), absolute);
  });

  it("treats empty, blank and non-strings as unset", () => {
    for (const raw of ["", "   ", undefined, 3, null]) {
      assert.equal(resolveConfiguredSolution(raw, folders), undefined);
    }
    assert.equal(resolveConfiguredSolution("App.slnx", []), undefined);
  });
});
