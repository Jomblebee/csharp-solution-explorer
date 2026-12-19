import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildStartupChoices, toggleFavorite } from "../../../src/solutionExplorer/launchProfiles/startupChoices.js";

const api = "/repo/src/Api/Api.csproj";
const worker = "/repo/src/Worker/Worker.csproj";
const admin = "/repo/tools/Admin/Admin.csproj";
const all = () => true;

describe("toggleFavorite", () => {
  it("adds a project that is not a favorite yet", () => {
    assert.deepEqual(toggleFavorite([api], worker), [api, worker]);
  });

  it("removes a project that already is a favorite", () => {
    assert.deepEqual(toggleFavorite([api, worker], api), [worker]);
  });

  it("does not modify the input list", () => {
    const favorites = [api];
    toggleFavorite(favorites, worker);
    assert.deepEqual(favorites, [api]);
  });
});

describe("buildStartupChoices", () => {
  it("lists favorites sorted by name and marks the current one", () => {
    const choices = buildStartupChoices([worker, api, admin], worker, all);
    assert.deepEqual(
      choices.map((c) => [c.name, c.favorite, c.current]),
      [
        ["Admin", true, false],
        ["Api", true, false],
        ["Worker", true, true],
      ],
    );
  });

  it("appends a current startup project that is not a favorite", () => {
    const choices = buildStartupChoices([api], admin, all);
    assert.deepEqual(
      choices.map((c) => [c.name, c.favorite, c.current]),
      [
        ["Api", true, false],
        ["Admin", false, true],
      ],
    );
  });

  it("hides favorites whose project file is gone", () => {
    const choices = buildStartupChoices([api, worker], undefined, (p) => p !== worker);
    assert.deepEqual(
      choices.map((c) => c.fsPath),
      [api],
    );
  });

  it("is empty with no favorites and no startup project", () => {
    assert.deepEqual(buildStartupChoices([], undefined, all), []);
  });

  it("ignores duplicate favorites", () => {
    assert.equal(buildStartupChoices([api, api], api, all).length, 1);
  });
});
