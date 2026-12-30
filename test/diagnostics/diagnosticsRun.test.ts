import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DiagnosticsRun, MAX_SAMPLES, MAX_SNAPSHOTS } from "../../src/diagnostics/diagnosticsRun.js";

const COUNTERS = { "cpu-usage": 5, "working-set": 100, "gc-heap-size": 40, "gen-0-gc-count": 3, "gen-2-gc-count": 1 };

function second(run: DiagnosticsRun, changed: Partial<typeof COUNTERS> = {}): void {
  for (const [name, value] of Object.entries({ ...COUNTERS, ...changed })) {
    run.add({ name, value, kind: "mean" });
  }
}

describe("DiagnosticsRun", () => {
  it("makes one sample of the counters of one interval", () => {
    const run = new DiagnosticsRun("Shop");
    second(run);
    assert.equal(run.samples.length, 0);
    second(run, { "working-set": 120, "cpu-usage": 130 });
    run.complete();
    assert.equal(run.complete(), undefined);
    assert.deepEqual(run.samples, [
      { memory: 100, heap: 40, cpu: 5, collections: 3, fullCollections: 1 },
      { memory: 120, heap: 40, cpu: 100, collections: 3, fullCollections: 1 },
    ]);
  });

  it("marks where the program stood still, once per place", () => {
    const run = new DiagnosticsRun("Shop");
    second(run);
    run.complete();
    run.pause();
    run.pause();
    assert.deepEqual(run.breaks, [1]);
    assert.equal(run.status, "paused");
  });

  it("keeps the last hour, with its breaks", () => {
    const run = new DiagnosticsRun("Shop");
    run.pause();
    for (let i = 0; i <= MAX_SAMPLES; i++) {
      second(run, { "working-set": i + 1 });
      run.complete();
    }
    run.pause();
    assert.equal(run.samples.length, MAX_SAMPLES);
    assert.equal(run.samples[0].memory, 2);
    assert.deepEqual(run.breaks, [MAX_SAMPLES]);
  });

  it("says what changed between two snapshots", () => {
    const run = new DiagnosticsRun("Shop");
    const type = (name: string, size: number): { name: string; shortName: string; count: number; size: number } => ({ name, shortName: name, count: 1, size });
    run.addSnapshot({ types: [type("Order", 10), type("Cart", 5)], count: 2, size: 15 });
    run.addSnapshot({ types: [type("Order", 30), type("Bill", 1)], count: 2, size: 31 });
    const [first, second] = run.snapshots;
    assert.deepEqual([first.number, first.change, first.types[0].change], [1, undefined, undefined]);
    assert.deepEqual([second.number, second.change], [2, 16]);
    assert.deepEqual(second.types.map((t) => t.change), [20, 1]);
  });

  it("keeps the last snapshots and their numbers", () => {
    const run = new DiagnosticsRun("Shop");
    for (let i = 0; i <= MAX_SNAPSHOTS; i++) {
      run.addSnapshot({ types: [], count: 0, size: 0 });
    }
    assert.equal(run.snapshots.length, MAX_SNAPSHOTS);
    assert.deepEqual([run.snapshots[0].number, run.snapshots.at(-1)?.number], [2, MAX_SNAPSHOTS + 1]);
  });
});
