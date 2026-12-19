import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import {
  ACTIVE_SOLUTION_KEY,
  ActiveSolutionState,
  type ActiveSolutionDeps,
} from "../../../src/solutionExplorer/activeSolution/activeSolutionState.js";
import type { Resolution } from "../../../src/solutionExplorer/activeSolution/activeSolutionRules.js";

const ws = path.join(path.sep, "work", "App");
const app = path.join(ws, "App.slnx");
const nested = path.join(ws, "Nested", "Nested.slnx");

/** A workspace with the given solutions on disk; its memento is a plain map that survives "reopening". */
function workspace(solutions: string[], memory = new Map<string, unknown>()) {
  const files = new Set(solutions);
  const settings: { solution?: string } = {};
  const deps: ActiveSolutionDeps = {
    store: {
      get: (key) => memory.get(key),
      update: async (key, value) => {
        memory.set(key, value);
      },
    },
    folders: () => [{ name: "App", fsPath: ws }],
    discover: async () => [...files].sort((a, b) => a.split(path.sep).length - b.split(path.sep).length),
    configured: () => settings.solution,
    exists: (file) => files.has(file),
  };
  return { deps, files, memory, settings, state: new ActiveSolutionState(deps) };
}

describe("ActiveSolutionState", () => {
  it("one solution: active right away, no start page", async () => {
    const { state } = workspace([app]);
    await state.refresh();
    assert.equal(state.activeSolution, app);
    assert.equal(state.choicePending, false);
  });

  it("two solutions: start page until the user picks, then that one", async () => {
    const { state } = workspace([app, nested]);
    await state.refresh();
    assert.equal(state.choicePending, true);
    assert.equal(state.activeSolution, undefined);
    assert.deepEqual(await state.candidates(), [app, nested]);

    await state.switchTo(nested);
    assert.equal(state.choicePending, false);
    assert.equal(state.activeSolution, nested);
  });

  it("remembers the pick when the workspace is opened again", async () => {
    const first = workspace([app, nested]);
    await first.state.refresh();
    await first.state.switchTo(nested);
    assert.deepEqual(first.memory.get(ACTIVE_SOLUTION_KEY), { folder: "App", path: "Nested/Nested.slnx" });

    const reopened = workspace([app, nested], first.memory);
    await reopened.state.refresh();
    assert.equal(reopened.state.activeSolution, nested);
  });

  it("uses the setting as the default after a rebuilt dev container (nothing remembered)", async () => {
    const { state, settings } = workspace([app, nested]);
    settings.solution = "App.slnx";
    await state.refresh();
    assert.equal(state.activeSolution, app);
  });

  it("falls back when the active solution is deleted, and notifies", async () => {
    const { state, files } = workspace([app, nested]);
    await state.refresh();
    await state.switchTo(nested);
    const seen: Resolution[] = [];
    state.onDidChange((r) => seen.push(r));

    files.delete(nested);
    await state.refresh();
    assert.equal(state.activeSolution, app);
    assert.deepEqual(seen, [{ kind: "active", solution: app, reason: "only" }]);
  });

  it("notifies only when the answer changes", async () => {
    const { state } = workspace([app]);
    let calls = 0;
    const stop = state.onDidChange(() => calls++);
    await state.refresh();
    await state.refresh();
    assert.equal(calls, 1);
    stop();
    await state.switchTo(app);
    assert.equal(calls, 1);
  });

  it("no solution: none, nothing pending", async () => {
    const { state } = workspace([]);
    await state.refresh();
    assert.deepEqual(state.current, { kind: "none" });
    assert.equal(state.choicePending, false);
  });

  it("a refresh that finishes after a pick does not undo the pick", async () => {
    const { state, deps } = workspace([app, nested]);
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const discover = deps.discover;
    deps.discover = async () => {
      await slow;
      return discover();
    };
    const pending = state.refresh();
    await state.switchTo(nested);
    release();
    await pending;
    assert.equal(state.activeSolution, nested);
  });
});
