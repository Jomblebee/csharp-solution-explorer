import assert from "node:assert/strict";
import * as net from "node:net";
import { test } from "node:test";
import { encodePacket, PacketReader, RdpConnection, type RdpPacket } from "../../../src/browser/firefoxDebugging/rdpConnection.js";

test("packets are cut out of the stream, also when they arrive in pieces or together", () => {
  const packets: RdpPacket[] = [{ from: "root", text: "grün" }, { from: "a", type: "paused" }];
  const bytes = Buffer.concat(packets.map(encodePacket));
  const reader = new PacketReader();
  assert.deepEqual([...bytes].flatMap((byte) => reader.push(Buffer.from([byte]))), packets);
  assert.deepEqual(new PacketReader().push(bytes), packets);
  assert.throws(() => new PacketReader().push(Buffer.from("GET / HTTP/1.1\r\nHost: x")));
});

test("answers find their question although events and acknowledgements come in between", async () => {
  const server = net.createServer((socket) => {
    const reader = new PacketReader();
    socket.on("data", (chunk: Buffer) => {
      for (const { type } of reader.push(chunk)) {
        if (type === "frames") {
          for (const answer of [{ type: "resumed" }, {}, { frames: [1] }]) {
            socket.write(encodePacket({ from: "thread", ...answer }));
          }
        } else if (type === "bad") {
          socket.write(encodePacket({ from: "thread", error: "wrong", message: "No." }));
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const events: RdpPacket[] = [];
  let closed = 0;
  const connection = new RdpConnection(net.connect((server.address() as net.AddressInfo).port, "127.0.0.1"), (event) => events.push(event), () => closed++);
  try {
    assert.deepEqual((await connection.ask("thread", "frames", "frames")).frames, [1]);
    assert.deepEqual(events, [{ from: "thread", type: "resumed" }, { from: "thread" }]);
    await assert.rejects(connection.ask("thread", "bad", "x"), /No\./);
    const open = connection.ask("thread", "never", "x");
    connection.close();
    await assert.rejects(open, /closed/);
    assert.equal(closed, 1);
  } finally {
    server.close();
  }
});
