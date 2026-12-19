import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TerminalPool } from "../../../src/debug/externalTerminal/terminalPool.js";

class FakeTerminal {
  disposed = false;
  constructor(readonly id: string) {}
  dispose(): void {
    this.disposed = true;
  }
}

/** A `create` callback that hands out distinguishable terminals and counts how often it ran. */
function factory(): { create: () => FakeTerminal; created: FakeTerminal[] } {
  const created: FakeTerminal[] = [];
  return {
    created,
    create: () => {
      const terminal = new FakeTerminal(`t${created.length}`);
      created.push(terminal);
      return terminal;
    },
  };
}

describe("TerminalPool", () => {
  it("reuses the terminal of the same name once its session released it", () => {
    const pool = new TerminalPool<FakeTerminal>();
    const { create, created } = factory();

    const first = pool.acquire("C#: Web", create);
    pool.release("C#: Web");
    const second = pool.acquire("C#: Web", create);

    assert.equal(second, first);
    assert.equal(created.length, 1);
  });

  it("creates a second terminal while the first is still busy", () => {
    const pool = new TerminalPool<FakeTerminal>();
    const { create, created } = factory();

    const first = pool.acquire("C#: Web", create);
    const second = pool.acquire("C#: Web", create);

    assert.notEqual(second, first);
    assert.equal(created.length, 2);
    // Releasing once frees exactly one of them, so the next run still reuses rather than adding a third.
    pool.release("C#: Web");
    assert.equal(pool.acquire("C#: Web", create), first);
    assert.equal(created.length, 2);
  });

  it("keeps different names apart", () => {
    const pool = new TerminalPool<FakeTerminal>();
    const { create, created } = factory();

    pool.acquire("C#: Web", create);
    pool.release("C#: Web");
    pool.acquire("C#: Api", create);

    assert.equal(created.length, 2);
  });

  it("ignores a release for an unknown or undefined name", () => {
    const pool = new TerminalPool<FakeTerminal>();
    const { create, created } = factory();

    const first = pool.acquire("C#: Web", create);
    // Most debug sessions own no pooled terminal at all — those releases must not free someone else's.
    pool.release(undefined);
    pool.release("C#: Other");
    assert.notEqual(pool.acquire("C#: Web", create), first);
    assert.equal(created.length, 2);
  });

  it("creates a new terminal after the user closed the old one by hand", () => {
    const pool = new TerminalPool<FakeTerminal>();
    const { create, created } = factory();

    const first = pool.acquire("C#: Web", create);
    pool.release("C#: Web");
    pool.forget(first);

    assert.notEqual(pool.acquire("C#: Web", create), first);
    assert.equal(created.length, 2);
  });

  it("disposes every pooled terminal exactly once and forgets them", () => {
    const pool = new TerminalPool<FakeTerminal>();
    const { create, created } = factory();

    pool.acquire("C#: Web", create);
    pool.release("C#: Web");
    pool.acquire("C#: Api", create);
    pool.dispose();

    assert.deepEqual(created.map((t) => t.disposed), [true, true]);
    // A second dispose must not touch the already-closed terminals again.
    pool.dispose();
    pool.acquire("C#: Web", create);
    assert.equal(created.length, 3);
  });
});
