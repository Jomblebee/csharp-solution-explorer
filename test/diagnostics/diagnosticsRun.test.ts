import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DiagnosticsRun, MAX_SAMPLES } from "../../src/diagnostics/diagnosticsRun.js";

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
});
