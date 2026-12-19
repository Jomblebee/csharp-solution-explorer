import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { scopeProjects } from "../../../src/solutionExplorer/activeSolution/solutionScope.js";

const ws = path.join(path.sep, "work", "App");
const at = (...parts: string[]): string => path.join(ws, ...parts);
const domain = at("src", "Domain", "Domain.csproj");
const web = at("src", "Web", "Web.csproj");
const tests = at("tests", "Domain.Tests", "Domain.Tests.csproj");
const stray = at("tools", "Stray", "Stray.csproj");
const all = [domain, web, tests, stray];
const onDisk = (file: string): boolean => all.includes(file);

describe("scopeProjects", () => {
  it("a solution is active: only its projects", () => {
    const result = scopeProjects({
      resolution: { kind: "active", solution: at("App.sln"), reason: "only" },
      workspaceProjects: all,
      solutionProjects: ["src/Domain/Domain.csproj", "tests\\Domain.Tests\\Domain.Tests.csproj"],
      foldersWithoutSolution: [],
      exists: onDisk,
    });
    assert.deepEqual(result, [domain, tests]);
  });

  it("drops a project the solution lists but that is missing on disk", () => {
    const result = scopeProjects({
      resolution: { kind: "active", solution: at("App.sln"), reason: "only" },
      workspaceProjects: all,
      solutionProjects: ["src/Domain/Domain.csproj", "src/Gone/Gone.csproj"],
      foldersWithoutSolution: [],
      exists: onDisk,
    });
    assert.deepEqual(result, [domain]);
  });

  it("resolves projects of a nested solution against its own folder", () => {
    const result = scopeProjects({
      resolution: { kind: "active", solution: at("src", "Nested.slnx"), reason: "remembered" },
      workspaceProjects: all,
      solutionProjects: ["Web/Web.csproj"],
      foldersWithoutSolution: [],
      exists: onDisk,
    });
    assert.deepEqual(result, [web]);
  });

  it("keeps the projects of a workspace folder without any solution, once", () => {
    const lib = path.join(path.sep, "work", "Lib");
    const libProject = path.join(lib, "Lib.csproj");
    const result = scopeProjects({
      resolution: { kind: "active", solution: at("App.sln"), reason: "only" },
      workspaceProjects: [...all, libProject],
      solutionProjects: ["src/Domain/Domain.csproj"],
      foldersWithoutSolution: [lib],
      exists: (file) => onDisk(file) || file === libProject,
    });
    assert.deepEqual(result, [domain, libProject]);
  });

  it("no solution in the workspace: every project, as before", () => {
    const result = scopeProjects({
      resolution: { kind: "none" },
      workspaceProjects: all,
      solutionProjects: [],
      foldersWithoutSolution: [ws],
      exists: onDisk,
    });
    assert.deepEqual(result, all);
  });

  it("a choice is pending: none, like the empty tree behind the start page", () => {
    const result = scopeProjects({
      resolution: { kind: "choose", candidates: [at("A.sln"), at("B.sln")] },
      workspaceProjects: all,
      solutionProjects: [],
      foldersWithoutSolution: [],
      exists: onDisk,
    });
    assert.deepEqual(result, []);
  });
});
