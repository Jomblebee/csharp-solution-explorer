import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { gunzipSync } from "node:zlib";
import { readCounter, type CounterValue } from "../../src/diagnostics/counters.js";
import { NetTraceReader } from "../../src/diagnostics/netTrace.js";

/** What a .NET 10 program answered in its first seconds: the answer to the request, then the stream. */
const recorded = gunzipSync(readFileSync(path.join(__dirname, "counters.nettrace.gz")));
const stream = recorded.subarray(recorded.readUInt16LE(14));

function read(chunkSize: number): CounterValue[] {
  const counters: CounterValue[] = [];
  const reader = new NetTraceReader((event, payload) => {
    const counter = readCounter(event, payload);
    if (counter) {
      counters.push(counter);
    }
  });
  for (let at = 0; at < stream.length; at += chunkSize) {
    reader.push(stream.subarray(at, at + chunkSize));
  }
  return counters;
}

describe("nettrace stream", () => {
  it("yields the runtime's counters", () => {
    const counters = read(stream.length);
    const memory = counters.filter((c) => c.name === "working-set");
    assert.ok(memory.length >= 2, `${memory.length} intervals`);
    assert.ok(memory.every((c) => c.kind === "mean" && c.value > 20 && c.value < 1000));
    const collections = counters.filter((c) => c.name === "gen-0-gc-count");
    assert.ok(collections.every((c) => c.kind === "increment" && Number.isInteger(c.value) && c.value > 0));
    assert.ok(counters.filter((c) => c.name === "cpu-usage").every((c) => c.value >= 0 && c.value <= 100));
  });

  it("yields the same, each counter once, however the stream is cut", () => {
    const whole = read(stream.length);
    assert.deepEqual(read(1), whole);
    assert.deepEqual(read(1000), whole);
  });

  it("refuses anything else", () => {
    assert.throws(() => new NetTraceReader(() => undefined).push(Buffer.alloc(100)), /not a nettrace stream/);
  });
});
