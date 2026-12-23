import assert from "node:assert/strict";
import * as net from "node:net";
import * as path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { FirefoxDebugger } from "../../../src/browser/firefoxDebugging/firefoxDebugger.js";
import { encodePacket, PacketReader, type RdpPacket } from "../../../src/browser/firefoxDebugging/rdpConnection.js";

interface Dap {
  type: string;
  event?: string;
  request_seq?: number;
  success?: boolean;
  message?: string;
  body?: Record<string, unknown>;
}

const file = path.resolve("/app/Counter.razor");

/** Plays the .NET debug proxy with a page whose runtime is found at once. */
function proxy(received: RdpPacket[]): net.Server {
  return net.createServer((socket) => {
    const say = (packet: RdpPacket): unknown => socket.write(encodePacket(packet));
    const reader = new PacketReader();
    say({ from: "root", applicationType: "browser" });
    socket.on("data", (chunk: Buffer) => {
      for (const packet of reader.push(chunk)) {
        received.push(packet);
        const from = packet.to;
        switch (packet.type) {
          case "listTabs":
            say({ from, tabs: [{ actor: "tab" }] });
            break;
          case "getWatcher":
            say({ from, actor: "watcher" });
            break;
          case "navigateTo":
            say({ from });
            say({ from: "watcher", type: "target-available-form", target: { actor: "page", url: packet.url, threadActor: "thread", consoleActor: "console" } });
            break;
          case "evaluateJSAsync":
            say({ from, resultID: "1" });
            say({ from, type: "evaluationResult", resultID: "1", hasException: false, result: 42 });
            break;
          case "attach":
            say({ from: "page", type: "resource-available-form", resources: [{ actor: "dotnet://1_2", url: pathToFileURL(file).href, dotNetUrl: "x" }] });
            say({ type: "Mono.runtimeReady" });
            say({ from });
            break;
          case "setBreakpoint":
            say({ from });
            say({ from, type: "paused", frame: { displayName: "mono_wasm_fire_debugger_agent_message_with_data_to_pause" } });
            break;
          case "frames":
            say({ from, frames: [{ actor: "dotnet:scope:1", displayName: "Click", where: { actor: "dotnet://1_2", line: 16, column: 8 } }, { actor: "js" }] });
            break;
          case "getEnvironment":
            say({ from, type: "function", bindings: { variables: { count: { value: 3 }, name: { value: "a\"b" }, list: { value: { type: "object", value: "List", actor: "dotnet:object:5" } } } } });
            break;
          case "prototypeAndProperties":
            say({ from, ownProperties: { Size: { value: 1 } }, prototype: {} });
            break;
          default:
            say({ from });
        }
      }
    });
  });
}

test("a breakpoint in a page is set, stops, shows its values and goes on", { timeout: 10_000 }, async () => {
  const received: RdpPacket[] = [];
  const server = proxy(received);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const messages: Dap[] = [];
  let changed: () => void = () => {};
  const firefox = new FirefoxDebugger((server.address() as net.AddressInfo).port, (message) => {
    messages.push(message as Dap);
    changed();
  });
  const until = async (matches: (message: Dap) => boolean): Promise<Dap> => {
    for (;;) {
      const found = messages.find(matches);
      if (found) {
        return found;
      }
      await new Promise<void>((resolve) => (changed = resolve));
    }
  };
  let seq = 0;
  const request = async (command: string, args = {}): Promise<Record<string, unknown>> => {
    const own = ++seq;
    firefox.handle({ seq: own, type: "request", command, arguments: args });
    const answer = await until((message) => message.request_seq === own);
    assert.ok(answer.success, `${command}: ${answer.message}`);
    return answer.body ?? {};
  };
  try {
    await request("initialize");
    await request("attach");
    const { breakpoints } = await request("setBreakpoints", { source: { path: file }, breakpoints: [{ line: 16 }] });
    assert.deepEqual(breakpoints, [{ id: 1, line: 16, verified: false }]);
    await request("configurationDone");
    await firefox.ready;
    await firefox.navigate("http://localhost:5000/");

    assert.equal((await until((message) => message.event === "stopped")).body?.reason, "breakpoint");
    assert.equal(received.find((packet) => packet.type === "setBreakpoint")?.to, "thread");
    assert.deepEqual((await request("stackTrace")).stackFrames, [
      { id: 0, name: "Click", line: 16, column: 9, source: { name: "Counter.razor", path: file } },
    ]);
    const { scopes } = await request("scopes", { frameId: 0 });
    const [{ variablesReference }] = scopes as { variablesReference: number }[];
    const { variables } = await request("variables", { variablesReference });
    assert.deepEqual(
      (variables as { name: string; value: string }[]).map(({ name, value }) => `${name}=${value}`),
      ["count=3", 'name="a\\"b"', "list=List"],
    );
    const list = (variables as { variablesReference: number }[])[2].variablesReference;
    assert.deepEqual((await request("variables", { variablesReference: list })).variables, [{ name: "Size", value: "1", variablesReference: 0 }]);
    assert.equal((await request("evaluate", { expression: "count", frameId: 0 })).result, "42");
    await request("next");
    assert.deepEqual(received.at(-1), { to: "thread", type: "resume", resumeLimit: { type: "next" } });
  } finally {
    firefox.dispose();
    server.close();
  }
});
