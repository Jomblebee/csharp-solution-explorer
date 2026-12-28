import assert from "node:assert/strict";
import { test } from "node:test";
import { OwnRequests } from "../../src/debug/dapRequests.js";

test("own requests get their answers, and only those", async () => {
  const written: { seq: number; command: string }[] = [];
  const own = new OwnRequests((message) => written.push(message as { seq: number; command: string }));
  const [first, second] = [own.request("threads", {}), own.request("continue", { threadId: 1 })];
  assert.deepEqual(written.map((message) => message.command), ["threads", "continue"]);
  assert.equal(own.take({ type: "response", request_seq: 3, success: true }), false);
  assert.equal(own.take({ type: "event", event: "stopped" }), false);
  assert.equal(own.take({ type: "response", request_seq: written[1].seq, success: true }), true);
  assert.equal(own.take({ type: "response", request_seq: written[0].seq, success: false, message: "no" }), true);
  assert.equal((await second).success, true);
  assert.equal((await first).message, "no");
});

test("nobody waits for an answer once the session has ended", async () => {
  const written: object[] = [];
  const own = new OwnRequests((message) => written.push(message));
  const open = own.request("evaluate", {});
  own.end();
  assert.equal((await open).success, false);
  assert.equal((await own.request("evaluate", {})).success, false);
  assert.equal(written.length, 1);
});
