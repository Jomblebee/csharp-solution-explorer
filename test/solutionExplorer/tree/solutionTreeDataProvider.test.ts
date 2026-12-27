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

test("a reload waits for a running reveal, but not for good", async (t) => {
  const { SolutionTreeDataProvider } = await import("../../../src/solutionExplorer/tree/solutionTreeDataProvider.js");
  const provider = new SolutionTreeDataProvider();
  provider.setViewVisible(true);
  const reveal = (): { end: () => void; fail: () => void; done: Promise<void> } => {
    let end = (): void => {};
    let fail = (): void => {};
    const running = new Promise<void>((resolve, reject) => {
      end = resolve;
      fail = () => reject(new Error("gone"));
    });
    return { end, fail, done: provider.reveal({ reveal: () => running } as never, {} as never, {}) };
  };

  reloads = 0;
  const first = reveal();
  const second = reveal();
  provider.refresh();
  provider.refresh();
  first.end();
  await first.done;
  assert.equal(reloads, 0, "one reveal still runs");
  second.fail();
  await assert.rejects(second.done, /gone/);
  assert.equal(reloads, 1, "both changes in one reload, also after a failed reveal");

  const unchanged = reveal();
  unchanged.end();
  await unchanged.done;
  assert.equal(reloads, 1, "no change, no reload");

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stuck = reveal();
  provider.refresh();
  t.mock.timers.tick(4_999);
  assert.equal(reloads, 1);
  t.mock.timers.tick(1);
  assert.equal(reloads, 2, "a reveal that never ends");
  stuck.end();
  await stuck.done;
  assert.equal(reloads, 2);
  provider.dispose();
});

test("reveals run one after the other, also after a failed one", async () => {
  const { SolutionTreeDataProvider } = await import("../../../src/solutionExplorer/tree/solutionTreeDataProvider.js");
  const provider = new SolutionTreeDataProvider();
  const steps: string[] = [];
  const reveal = (name: string): Promise<void> =>
    provider.reveal(
      {
        reveal: async () => {
          steps.push(`${name} starts`);
          await new Promise((resolve) => setImmediate(resolve));
          steps.push(`${name} ends`);
          if (name === "a") {
            throw new Error("gone");
          }
        },
      } as never,
      {} as never,
      {},
    );
  const results = await Promise.allSettled([reveal("a"), reveal("b")]);
  assert.deepEqual(results.map((result) => result.status), ["rejected", "fulfilled"]);
  assert.deepEqual(steps, ["a starts", "a ends", "b starts", "b ends"]);
  provider.dispose();
});
