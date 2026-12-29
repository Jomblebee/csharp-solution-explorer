import * as assert from "node:assert/strict";
import { once } from "node:events";
import * as http from "node:http";
import * as net from "node:net";
import { test } from "node:test";
import { CdpHub, type CdpTransport } from "../../../src/browser/window/cdpHub.js";
import { RelayServer } from "../../../src/browser/window/relayServer.js";

interface Sent {
  id: number;
  method: string;
  sessionId?: string;
  params: Record<string, unknown>;
}

/** A browser that answers every command with what `answer` returns. */
class FakeBrowser implements CdpTransport {
  onMessage: (text: string) => void = () => {};
  onClose: () => void = () => {};
  readonly sent: Sent[] = [];
  constructor(private readonly answer: (command: Sent) => object = () => ({})) {}
  send(text: string): void {
    const command = JSON.parse(text) as Sent;
    this.sent.push(command);
    queueMicrotask(() => this.emit({ id: command.id, result: this.answer(command) }));
  }
  emit(message: object): void {
    this.onMessage(JSON.stringify(message));
  }
  close(): void {
    this.onClose();
  }
}

class FakeClient {
  readonly received: Record<string, unknown>[] = [];
  closed = false;
  send(text: string): void {
    this.received.push(JSON.parse(text) as Record<string, unknown>);
  }
  close(): void {
    this.closed = true;
  }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

test("two clients with the same command ids each get their own answers and sessions", async () => {
  let session = 0;
  const browser = new FakeBrowser(({ method }) => (method === "Target.attachToBrowserTarget" ? { sessionId: `S${++session}` } : {}));
  const events: string[] = [];
  const hub = new CdpHub(browser, (method) => events.push(method), () => {});
  const [a, b] = [new FakeClient(), new FakeClient()];
  for (const client of [a, b]) {
    hub.connect(client);
    // The .NET proxy writes null where js-debug writes nothing.
    hub.receiveFromClient(client, JSON.stringify({ id: 1, method: "Target.attachToBrowserTarget", params: {}, sessionId: null }));
  }
  await tick();
  assert.deepEqual(a.received, [{ id: 1, result: { sessionId: "S1" } }]);
  assert.deepEqual(b.received, [{ id: 1, result: { sessionId: "S2" } }]);
  assert.equal("sessionId" in browser.sent[0], false);

  browser.emit({ method: "Target.attachedToTarget", sessionId: "S2", params: { sessionId: "S2-page", targetInfo: { targetId: "t" } } });
  browser.emit({ method: "Debugger.paused", sessionId: "S2-page", params: {} });
  browser.emit({ method: "Target.targetCreated", params: { targetInfo: { targetId: "t", type: "page", url: "" } } });
  assert.equal(a.received.length, 1);
  assert.deepEqual(b.received.slice(1).map((message) => (message as { method?: string }).method), ["Target.attachedToTarget", "Debugger.paused"]);
  assert.deepEqual(events, ["Target.targetCreated"]);
});

test("a debugger that goes away lets go of the pages", async () => {
  const browser = new FakeBrowser(() => ({ sessionId: "S1" }));
  const hub = new CdpHub(browser, () => {}, () => {});
  const client = new FakeClient();
  hub.connect(client);
  hub.receiveFromClient(client, JSON.stringify({ id: 1, method: "Target.attachToBrowserTarget" }));
  await tick();
  hub.disconnect(client);
  const last = browser.sent.at(-1);
  assert.equal(last?.method, "Target.detachFromTarget");
  assert.deepEqual(last?.params, { sessionId: "S1" });
});

test("the end of the browser ends the clients and pending commands", async () => {
  const browser = new FakeBrowser();
  let closed = 0;
  const hub = new CdpHub(browser, () => {}, () => closed++);
  const client = new FakeClient();
  hub.connect(client);
  browser.close();
  assert.equal(closed, 1);
  assert.ok(client.closed);
  await assert.rejects(hub.command("Browser.getVersion"));
});

const version = (port: number, headers: http.OutgoingHttpHeaders = {}): Promise<{ status?: number; body: string }> =>
  new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path: "/json/version", headers, agent: false }, (response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => (body += chunk.toString()));
        response.on("end", () => resolve({ status: response.statusCode, body }));
      })
      .on("error", reject);
  });

test("a debugger finds the browser and talks to it over the relay", async () => {
  const browser = new FakeBrowser(({ method }) => (method === "Browser.getVersion" ? { product: "Chrome/1", protocolVersion: "1.3" } : { big: "x".repeat(70_000) }));
  const relay = await RelayServer.start();
  try {
    assert.equal((await version(relay.port)).status, 404, "nothing is offered before serve()");
    relay.serve(new CdpHub(browser, () => {}, () => {}));
    const { body } = await version(relay.port);
    const { Browser, webSocketDebuggerUrl } = JSON.parse(body) as Record<string, string>;
    assert.equal(Browser, "Chrome/1");
    // Any program may ask, so the answer must not lead to the browser.
    assert.ok(!body.includes(new URL(relay.debuggerUrl).pathname));
    const guessed = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      guessed.onerror = resolve;
      guessed.onopen = () => reject(new Error("the published address works"));
    });
    // A web page (it sends an Origin) and a rebound DNS name must not reach the browser.
    assert.equal((await version(relay.port, { Origin: "http://evil.test" })).status, 404);
    assert.equal((await version(relay.port, { Host: "evil.test" })).status, 404);

    const socket = new WebSocket(relay.debuggerUrl);
    const answer = new Promise<string>((resolve, reject) => {
      socket.onmessage = (event) => resolve(String(event.data));
      socket.onerror = () => reject(new Error("socket error"));
    });
    await new Promise((resolve) => (socket.onopen = resolve));
    socket.send(JSON.stringify({ id: 7, method: "Page.enable", params: { pad: "y".repeat(70_000) } }));
    const { id, result } = JSON.parse(await answer) as { id: number; result: { big: string } };
    assert.equal(id, 7);
    assert.equal(result.big.length, 70_000);
    socket.close();
  } finally {
    relay.dispose();
  }
});

test("only the companion's secret path brings a browser", async () => {
  let transport: CdpTransport | undefined;
  const relay = await RelayServer.start((connected) => (transport = connected));
  try {
    const wrong = new WebSocket(`ws://127.0.0.1:${relay.port}/guess`);
    await new Promise((resolve) => (wrong.onerror = resolve));
    assert.equal(transport, undefined);
    const socket = new WebSocket(`ws://127.0.0.1:${relay.port}${relay.companionPath}`);
    await new Promise((resolve) => (socket.onopen = resolve));
    assert.ok(transport);
    const closed = new Promise<void>((resolve) => (transport!.onClose = resolve));
    const received = new Promise((resolve) => (transport!.onMessage = resolve));
    socket.send("from the browser");
    assert.equal(await received, "from the browser");
    socket.close();
    await closed;
  } finally {
    relay.dispose();
  }
});

test("the port of the relay before is used again, also with a client still connected, and another one when it is taken", async () => {
  const first = await RelayServer.start();
  const { port } = first;
  const socket = net.connect(port, "127.0.0.1");
  await once(socket, "connect");
  const taken = await RelayServer.start(undefined, port);
  assert.notEqual(taken.port, port);
  first.dispose();
  const again = await RelayServer.start(undefined, port);
  assert.equal(again.port, port);
  socket.destroy();
  taken.dispose();
  again.dispose();
});
