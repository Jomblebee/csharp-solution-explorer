import { vscode } from "../../shared/vscodeStub.js";
import { test } from "node:test";
import assert from "node:assert/strict";

let reloads = 0;
vscode.EventEmitter = class {
  readonly event = () => ({ dispose() {} });
  fire(): void {
    reloads++;
  }
  dispose(): void {}
};
// Classes the tree items extend.
vscode.TreeItem = class {};

test("a hidden view is reloaded once, when it is shown", async () => {
  const { SolutionTreeDataProvider } = await import("../../../src/solutionExplorer/tree/solutionTreeDataProvider.js");
  const provider = new SolutionTreeDataProvider();
  const reloadsDuring = (action: () => void): number => {
    reloads = 0;
    action();
    return reloads;
  };

  assert.equal(reloadsDuring(() => provider.refresh()), 0, "hidden");
  assert.equal(reloadsDuring(() => provider.setViewVisible(true)), 1, "shown for the first time");
  assert.equal(reloadsDuring(() => provider.refresh()), 1, "visible");
  assert.equal(reloadsDuring(() => provider.setViewVisible(false)), 0, "hidden again");
  assert.equal(reloadsDuring(() => provider.setViewVisible(true)), 0, "shown without a change");
  provider.setViewVisible(false);
  assert.equal(reloadsDuring(() => { provider.refresh(); provider.refresh(); }), 0, "changed while hidden");
  assert.equal(reloadsDuring(() => provider.setViewVisible(true)), 1, "shown after changes");
  provider.dispose();
});
