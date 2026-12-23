import assert from "node:assert/strict";
import * as net from "node:net";
import { test } from "node:test";
import { startBrowserBridge } from "../../../src/browser/firefoxDebugging/browserBridge.js";
import { encodePacket, PacketReader, type RdpPacket } from "../../../src/browser/firefoxDebugging/rdpConnection.js";

test("the bridge asks the page to wait at its start, tells of the runtime, and ends the connection with the page", { timeout: 10_000 }, async () => {
  const asked: string[] = [];
  const browser = net.createServer((socket) => {
    const reader = new PacketReader();
    socket.on("data", (chunk: Buffer) => {
      for (const { text } of reader.push(chunk)) {
        asked.push(String(text));
        socket.write(encodePacket({ from: "console", type: "evaluationResult", input: text, result: true }));
        socket.write(encodePacket({ from: "w", type: "target-destroyed-form", target: { isTopLevelTarget: false } }));
        socket.write(encodePacket({ from: "w", type: "target-destroyed-form", target: { isTopLevelTarget: true } }));
      }
    });
    socket.on("error", () => undefined);
  });
  await new Promise<void>((resolve) => browser.listen(0, "127.0.0.1", resolve));
  const events: string[] = [];
  const bridge = await startBrowserBridge((browser.address() as net.AddressInfo).port, {
    pageGone: () => events.push("gone"),
    runtimeFound: () => events.push("runtime"),
  });
  try {
    const received: RdpPacket[] = [];
    const reader = new PacketReader();
    const proxy = net.connect(bridge.port, "127.0.0.1");
    proxy.on("data", (chunk: Buffer) => received.push(...reader.push(chunk)));
    proxy.on("error", () => undefined);
    const closed = new Promise((resolve) => proxy.on("close", resolve));
    proxy.write(encodePacket({ to: "console", type: "evaluateJSAsync", text: "getDotnetRuntime(0).INTERNAL.mono_wasm_runtime_is_ready" }));
    await closed;
    assert.match(asked[0], /^globalThis\.dotnetDebugger = true, getDotnetRuntime/);
    assert.deepEqual(events, ["runtime", "gone"]);
    assert.ok(received.every(({ target }) => !(target as { isTopLevelTarget?: boolean } | undefined)?.isTopLevelTarget));
  } finally {
    bridge.dispose();
    browser.close();
  }
});
