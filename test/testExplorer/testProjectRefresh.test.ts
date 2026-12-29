import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RunGate, planRefresh, staleTestItems } from "../../src/testExplorer/testProjectRefresh.js";

const signature = (content: string, mtp = true) => ({ mtp, content });

describe("planRefresh", () => {
  it("leaves unchanged projects alone and names the added, removed and changed ones", () => {
    const known = new Map([
      ["same", signature("a")],
      ["edited", signature("a")],
      ["switched", signature("a")],
      ["gone", signature("a")],
    ]);
    const found = new Map([
      ["same", signature("a")],
      ["edited", signature("b")],
      ["switched", signature("a", false)],
      ["new", signature("a")],
    ]);

    assert.deepEqual(planRefresh(known, found), { add: ["new"], remove: ["gone"], changed: ["edited", "switched"] });
  });
});

interface Node {
  id: string;
  children: Node[];
}

const node = (id: string, ...children: Node[]): Node => ({ id, children });

describe("staleTestItems", () => {
  it("returns the topmost item of every branch the discovery no longer reports", () => {
    const tree = node(
      "project",
      node("A", node("a1"), node("a2")),
      node("B", node("b1")),
      node("C", node("Adds", node("Adds(1)"), node("Adds(2)"))),
    );

    const stale = staleTestItems(tree, new Set(["a1", "Adds(1)"]));

    assert.deepEqual(
      stale.map((item) => item.id),
      ["a2", "B", "Adds(2)"],
    );
  });

  it("keeps the cases below a discovered method, which only a run reports", () => {
    const tree = node("project", node("C", node("Adds", node("Adds(1)"))));

    assert.deepEqual(staleTestItems(tree, new Set(["Adds"])), []);
  });
});

describe("RunGate", () => {
  it("holds a task back until the last run has ended, and runs it once", () => {
    const gate = new RunGate();
    let calls = 0;
    const task = (): void => {
      calls++;
    };
    const first = gate.runStarted();
    const second = gate.runStarted();
    gate.whenIdle(task);
    gate.whenIdle(task);
    first();
    first();
    assert.equal(calls, 0);
    second();
    assert.equal(calls, 1);
    gate.whenIdle(task);
    assert.equal(calls, 2);
  });
});
