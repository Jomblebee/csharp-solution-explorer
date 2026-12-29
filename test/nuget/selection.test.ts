import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

interface Project {
  fsPath: string;
  packages: { id: string; version: string }[];
}

interface Selection {
  defaultTicks(projects: Project[], id: string | null, preselectFsPath?: string): string[];
  ticksAfterStateChange(state: {
    solution: { projects: Project[] };
    selectedId: string | null;
    preselect?: string;
    checked: Set<string>;
    tickedByHand: boolean;
  }): Set<string>;
}

// The webview's own script, which only touches `globalThis`.
let defaultTicks: Selection["defaultTicks"];
let ticksAfterStateChange: Selection["ticksAfterStateChange"];
before(async () => {
  const script: string = "../../media/nugetManager/selection.js";
  await import(script);
  ({ defaultTicks, ticksAfterStateChange } = (globalThis as unknown as { CseNugetSelection: Selection })
    .CseNugetSelection);
});

const project = (fsPath: string, ...ids: string[]): Project => ({
  fsPath,
  packages: ids.map((id) => ({ id, version: "1.0.0" })),
});
const solution = [project("A"), project("B", "Serilog"), project("C", "serilog")];

describe("defaultTicks", () => {
  it("ticks exactly the projects that have the package", () => {
    assert.deepEqual(defaultTicks(solution, "Serilog"), ["B", "C"]);
    assert.deepEqual(defaultTicks(solution, "Serilog", "A"), ["B", "C"]);
  });

  it("ticks nothing for a package nobody has", () => {
    assert.deepEqual(defaultTicks(solution, "Polly"), []);
  });

  it("ticks the project the manager was opened for, or the only one there is", () => {
    assert.deepEqual(defaultTicks(solution, "Polly", "A"), ["A"]);
    assert.deepEqual(defaultTicks([project("A")], "Polly"), ["A"]);
  });
});

describe("ticksAfterStateChange", () => {
  const state = { solution: { projects: solution }, selectedId: "Serilog", checked: new Set(["A", "gone"]) };

  it("keeps what was ticked by hand, minus projects that are gone", () => {
    assert.deepEqual([...ticksAfterStateChange({ ...state, tickedByHand: true })], ["A"]);
  });

  it("follows the package otherwise", () => {
    assert.deepEqual([...ticksAfterStateChange({ ...state, tickedByHand: false })], ["B", "C"]);
  });
});
