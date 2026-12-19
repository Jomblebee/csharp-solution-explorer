import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createSerialQueue } from "../../src/shared/serialQueue.js";

function deferred(): { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("createSerialQueue", () => {
  it("starts a task only after the one before it has finished", async () => {
    const queue = createSerialQueue();
    const log: string[] = [];
    const first = deferred();
    const a = queue.run(async () => {
      log.push("a start");
      await first.promise;
      log.push("a end");
    });
    const b = queue.run(async () => {
      log.push("b start");
    });
    await tick();
    assert.deepEqual(log, ["a start"]);
    first.resolve();
    await Promise.all([a, b]);
    assert.deepEqual(log, ["a start", "a end", "b start"]);
  });

  it("returns each task's own result", async () => {
    const queue = createSerialQueue();
    const [x, y] = await Promise.all([queue.run(async () => 1), queue.run(async () => "two")]);
    assert.equal(x, 1);
    assert.equal(y, "two");
  });

  it("runs the next task after one that failed, and rejects only the failed one", async () => {
    const queue = createSerialQueue();
    const failed = queue.run(async () => {
      throw new Error("build crashed");
    });
    const next = queue.run(async () => "ran");
    await assert.rejects(failed, /build crashed/);
    assert.equal(await next, "ran");
  });

  it("is busy while a task runs or waits and idle once all settled", async () => {
    const queue = createSerialQueue();
    assert.equal(queue.busy, false);
    const gate = deferred();
    const a = queue.run(() => gate.promise);
    const b = queue.run(async () => undefined);
    assert.equal(queue.busy, true);
    gate.resolve();
    await Promise.all([a, b]);
    await tick();
    assert.equal(queue.busy, false);
  });
});
