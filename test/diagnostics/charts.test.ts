import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

interface Charts {
  ceiling(value: number, least: number): number;
  points(values: number[], max: number): string;
  indexAt(fraction: number, count: number): number | undefined;
  clock(seconds: number): string;
}

let charts: Charts;
before(async () => {
  const script: string = "../../media/diagnostics/charts.js";
  await import(script);
  charts = (globalThis as unknown as { CseCharts: Charts }).CseCharts;
});

describe("diagnostics charts", () => {
  it("scales to the next round number", () => {
    assert.deepEqual([0, 10, 11, 230, 401, 990].map((value) => charts.ceiling(value, 10)), [10, 10, 15, 300, 500, 1000]);
  });

  it("draws a minute before it squeezes the curve", () => {
    assert.equal(charts.points([0, 50, 100], 100), "0.0,100.0 16.7,50.0 33.3,0.0");
    assert.ok(charts.points(Array<number>(121).fill(100), 100).endsWith(" 1000.0,0.0"));
  });

  it("finds the sample under the pointer", () => {
    assert.equal(charts.indexAt(0.5, 61), 30);
    assert.equal(charts.indexAt(0.5, 10), undefined);
    assert.equal(charts.indexAt(0, 0), undefined);
  });

  it("shows the time", () => {
    assert.deepEqual([5, 65, 3661].map((s) => charts.clock(s)), ["0:05", "1:05", "1:01:01"]);
  });
});
