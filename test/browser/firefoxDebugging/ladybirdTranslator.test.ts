import assert from "node:assert/strict";
import { test } from "node:test";
import type { RdpPacket } from "../../../src/browser/firefoxDebugging/rdpConnection.js";
import { LadybirdTranslator } from "../../../src/browser/firefoxDebugging/ladybirdTranslator.js";

const target = { type: "target-available-form", target: { threadActor: "thread1" }, from: "w" };
const evaluate = { to: "console9", type: "evaluateJSAsync", text: "x //# sourceURL=y", options: { eager: true } };

test("evaluations are counted from 0 per page, whatever Ladybird counts", () => {
  const translator = new LadybirdTranslator();
  const ids = (resultID: string): unknown[] => [
    ...translator.toProxy({ from: "console9", resultID }),
    ...translator.toProxy({ from: "console9", type: "evaluationResult", resultID }),
  ].map((packet) => packet.resultID);
  translator.toProxy(target);
  assert.deepEqual(ids("server0-console9-7"), ["0-0", "0-0"]);
  assert.deepEqual(ids("server0-console9-8"), ["0-1", "0-1"]);
  translator.toProxy(target);
  assert.deepEqual(ids("server0-console9-9"), ["0-0", "0-0"]);
});

test("pauses are reported by the thread, and evaluations name the stopped frame until it goes on", () => {
  const translator = new LadybirdTranslator();
  translator.toProxy(target);
  const state = (resource: object): RdpPacket => ({ type: "resources-available-array", array: [["thread-state", [resource]]], from: "f" });
  const frame = { actor: "frame3", displayName: "f" };
  assert.deepEqual(translator.toProxy(state({ state: "paused", why: { type: "x" }, frame })), [{ type: "paused", why: { type: "x" }, frame, from: "thread1" }]);
  assert.equal(translator.toBrowser(evaluate).forward?.frameActor, "frame3");
  assert.deepEqual(translator.toProxy(state({ state: "resumed" })), [{ type: "resumed", from: "thread1" }]);
  assert.equal(translator.toBrowser(evaluate).forward?.frameActor, undefined);
});

test("an evaluation that throws still has a result", () => {
  const { forward } = new LadybirdTranslator().toBrowser(evaluate);
  assert.equal(forward?.options, undefined);
  // oxlint-disable-next-line no-eval -- runs our own generated expression
  assert.equal((0, eval)(String(forward?.text)), undefined);
  // oxlint-disable-next-line no-eval -- runs our own generated expression
  assert.equal((0, eval)(String(new LadybirdTranslator().toBrowser({ ...evaluate, text: "1 + 1 //# sourceURL=y" }).forward?.text)), 2);
});

test("what Ladybird refuses does not reach it", () => {
  const translator = new LadybirdTranslator();
  assert.deepEqual(translator.toBrowser({ to: "thread1", type: "setBreakpoint" }), { answer: { from: "thread1" } });
  assert.deepEqual(translator.toBrowser({ type: "evaluationResult", resultID: "0-1" }), {});
  assert.deepEqual(translator.toBrowser({ to: "thread1", type: "resume" }), { forward: { to: "thread1", type: "resume" } });
});
