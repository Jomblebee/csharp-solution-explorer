import * as assert from "node:assert/strict";
import { test } from "node:test";
import { acceptKey, encodeFrame, FrameReader, Opcode } from "../../../src/browser/window/webSocketFrames.js";

const mask = Buffer.from([1, 2, 3, 4]);

test("the handshake answer of RFC 6455", () => {
  assert.equal(acceptKey("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
});

test("messages of every length class survive, masked and not, in any split", () => {
  for (const length of [0, 125, 126, 65535, 65536, 200_000]) {
    const payload = Buffer.alloc(length, "ab");
    for (const bytes of [encodeFrame(Opcode.Text, payload), encodeFrame(Opcode.Text, payload, mask)]) {
      const reader = new FrameReader();
      const step = Math.max(1, Math.floor(bytes.length / 7));
      const messages = [];
      for (let at = 0; at < bytes.length; at += step) {
        messages.push(...reader.push(bytes.subarray(at, at + step)));
      }
      assert.equal(messages.length, 1);
      assert.ok(messages[0].data.equals(payload), `length ${length}`);
    }
  }
});

test("a message in parts, with a ping in between", () => {
  const first = encodeFrame(Opcode.Text, Buffer.from("he"), mask);
  first[0] &= 0x7f;
  const reader = new FrameReader();
  const messages = reader.push(
    Buffer.concat([first, encodeFrame(Opcode.Ping, Buffer.from("?"), mask), encodeFrame(Opcode.Continuation, Buffer.from("llo"), mask)]),
  );
  assert.deepEqual(messages.map(({ opcode, data }) => [opcode, data.toString()]), [
    [Opcode.Ping, "?"],
    [Opcode.Text, "hello"],
  ]);
});

test("violations end the connection", () => {
  assert.throws(() => new FrameReader().push(encodeFrame(Opcode.Continuation, Buffer.from("x"), mask)));
  assert.throws(() => new FrameReader().push(Buffer.from([0xc1, 0x00])));
  assert.throws(() => new FrameReader().push(Buffer.from([0x82, 0x7f, 0, 0, 1, 0, 0, 0, 0, 0])));
});
