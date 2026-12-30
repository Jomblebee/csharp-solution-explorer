import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { gunzipSync } from "node:zlib";
import { csharpName, HeapSnapshotReader, type HeapSnapshot } from "../../src/diagnostics/heapSnapshot.js";
import { NetTraceReader } from "../../src/diagnostics/netTrace.js";

/** What a .NET 10 program with 500 orders answered when asked for its objects. */
const recorded = gunzipSync(readFileSync(path.join(__dirname, "heap.nettrace.gz")));
const stream = recorded.subarray(recorded.readUInt16LE(14));
const BULK_EDGE = 19;

function read(names = new Map<number, string>(), without?: number): HeapSnapshot | undefined {
  const reader = new HeapSnapshotReader(names);
  let snapshot: HeapSnapshot | undefined;
  new NetTraceReader((event, payload) => {
    if (event.id !== without) {
      snapshot ??= reader.add(event, payload);
    }
  }).push(stream);
  return snapshot;
}

describe("heap snapshot", () => {
  it("lists the objects by type, the largest first", () => {
    const snapshot = read();
    assert.ok(snapshot);
    const use = (name: string): unknown => snapshot.types.find((t) => t.name === name);
    // A header, a pointer to the type and two or three fields of eight bytes each.
    assert.deepEqual(use("Shop.Order"), { name: "Shop.Order", shortName: "Order", count: 500, size: 500 * 40 });
    assert.deepEqual(use("System.Collections.Generic.List<Shop.Order>"), {
      name: "System.Collections.Generic.List<Shop.Order>",
      shortName: "List<Order>",
      count: 1,
      size: 32,
    });
    assert.ok(snapshot.types.every((t, i) => i === 0 || t.size <= snapshot.types[i - 1].size));
    assert.equal(snapshot.count, snapshot.types.reduce((sum, t) => sum + t.count, 0));
    assert.equal(snapshot.size, snapshot.types.reduce((sum, t) => sum + t.size, 0));
  });

  it("keeps the names of the types for the next snapshot", () => {
    const names = new Map<number, string>();
    read(names);
    assert.ok([...names.values()].includes("Shop.Order"));
    const BULK_TYPE = 15;
    assert.ok(read(names, BULK_TYPE)?.types.some((t) => t.name === "Shop.Order"));
    assert.deepEqual(read(new Map(), BULK_TYPE)?.types.map((t) => t.name), ["(unknown)"]);
  });

  it("refuses a list with something missing", () => {
    assert.throws(() => read(new Map(), BULK_EDGE), /too many objects/);
  });

  it("writes the names of types as C# does", () => {
    assert.equal(csharpName("System.Collections.Generic.Dictionary`2[System.String,Shop.Order+Line[]]"), "System.Collections.Generic.Dictionary<System.String, Shop.Order.Line[]>");
    assert.equal(csharpName("System.Int32[,][]"), "System.Int32[,][]");
    assert.equal(csharpName("System.Lazy`1[System.Collections.Generic.List`1[System.Byte[]]][]"), "System.Lazy<System.Collections.Generic.List<System.Byte[]>>[]");
  });
});
