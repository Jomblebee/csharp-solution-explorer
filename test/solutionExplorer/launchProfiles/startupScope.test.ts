import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { takeStartupProject, withStartupProject } from "../../../src/solutionExplorer/launchProfiles/startupScope.js";

describe("startup project per solution", () => {
  it("each solution keeps its own startup project", () => {
    let map = withStartupProject({}, "/w/A.sln", "/w/a/Api.csproj");
    map = withStartupProject(map, "/w/B.sln", "/w/b/Cli.csproj");
    assert.equal(takeStartupProject(map, "/w/A.sln", undefined).project, "/w/a/Api.csproj");
    assert.equal(takeStartupProject(map, "/w/B.sln", undefined).project, "/w/b/Cli.csproj");
    assert.equal(takeStartupProject(map, "/w/C.sln", undefined).project, undefined);
  });

  it("clearing removes only that solution's entry", () => {
    const map = withStartupProject({ "/w/A.sln": "/w/a.csproj", "/w/B.sln": "/w/b.csproj" }, "/w/A.sln", undefined);
    assert.deepEqual(map, { "/w/B.sln": "/w/b.csproj" });
  });

  it("the startup project from before goes to the first solution without one", () => {
    const first = takeStartupProject({}, "/w/A.sln", "/w/old.csproj");
    assert.deepEqual(first, { project: "/w/old.csproj", map: { "/w/A.sln": "/w/old.csproj" }, migrated: true });
    const kept = takeStartupProject({ "/w/A.sln": "/w/a.csproj" }, "/w/A.sln", "/w/old.csproj");
    assert.deepEqual(kept, { project: "/w/a.csproj", map: { "/w/A.sln": "/w/a.csproj" }, migrated: false });
  });

  it("does not change the map it was given", () => {
    const map = { "/w/A.sln": "/w/a.csproj" };
    withStartupProject(map, "/w/B.sln", "/w/b.csproj");
    takeStartupProject(map, "/w/C.sln", "/w/old.csproj");
    assert.deepEqual(map, { "/w/A.sln": "/w/a.csproj" });
  });
});
