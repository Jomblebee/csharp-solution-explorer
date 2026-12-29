import * as assert from "node:assert/strict";
import { test } from "node:test";
import { retryWhileLocked } from "./lockedFiles.js";

const failing = (code: string, times: number): { action: () => void; calls: () => number } => {
  let calls = 0;
  return {
    action: () => {
      if (++calls <= times) {
        throw Object.assign(new Error(code), { code });
      }
    },
    calls: () => calls,
  };
};

test("a locked file is tried again until it is free", () => {
  const { action, calls } = failing("EBUSY", 2);
  retryWhileLocked(action);
  assert.equal(calls(), 3);
});

test("a folder another program still writes into is tried again too", () => {
  const { action, calls } = failing("ENOTEMPTY", 1);
  retryWhileLocked(action);
  assert.equal(calls(), 2);
});

test("a file that stays locked is reported in the end", () => {
  assert.throws(() => retryWhileLocked(failing("EPERM", Infinity).action, 150), /EPERM/);
});

test("other errors are reported at once", () => {
  const { action, calls } = failing("ENOENT", 1);
  assert.throws(() => retryWhileLocked(action), /ENOENT/);
  assert.equal(calls(), 1);
});
