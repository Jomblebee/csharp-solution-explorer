import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createExitNotifier } from "../../src/testExplorer/mtpExitNotifier.js";

describe("createExitNotifier", () => {
  it("sends the exit notification once, however often it is called", async () => {
    let sends = 0;
    const notify = createExitNotifier(async () => {
      sends++;
    });
    await notify();
    await notify();
    await Promise.all([notify(), notify()]);
    assert.equal(sends, 1);
  });

  it("resolves when the send fails because the host already closed the socket", async () => {
    let sends = 0;
    const notify = createExitNotifier(() => {
      sends++;
      return Promise.reject(Object.assign(new Error("Cannot call write after a stream was destroyed"), { code: "ERR_STREAM_DESTROYED" }));
    });
    await notify();
    await notify();
    assert.equal(sends, 1);
  });

  it("resolves when the send throws synchronously", async () => {
    const notify = createExitNotifier(() => {
      throw new Error("connection disposed");
    });
    await notify();
  });

  it("leaves no unhandled rejection when the caller does not await it", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const notify = createExitNotifier(() => Promise.reject(new Error("ERR_STREAM_DESTROYED")));
      void notify();
      void notify();
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    assert.deepEqual(unhandled, []);
  });
});
