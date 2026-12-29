// A small server on this machine's loopback address with two doors:
//  - a secret `/devtools/browser/…`, for js-debug and the .NET debug proxy, which cannot use the
//    browser's pipe. js-debug insists on asking `/json/version` first, as Chromium offers it; the
//    answer names no working address, because every program on this machine can ask;
//  - a path only we know, where VS Code's companion in the user's window brings a remote browser.

import { randomBytes, randomUUID } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import type { CdpHub, CdpTransport } from "./cdpHub.js";
import { acceptKey, encodeFrame, FrameReader, Opcode } from "./webSocketFrames.js";

/** The server side of an accepted WebSocket. */
export class WebSocketTransport implements CdpTransport {
  onMessage: (text: string) => void = () => {};
  onClose: () => void = () => {};
  private readonly reader = new FrameReader();
  private closed = false;

  constructor(
    private readonly socket: Duplex,
    head: Buffer,
  ) {
    socket.on("data", (chunk: Buffer) => this.receive(chunk));
    socket.on("close", () => this.ended());
    socket.on("error", () => this.ended());
    if (head.length > 0) {
      // After the caller has set the handlers above.
      setImmediate(() => this.receive(head));
    }
  }

  send(text: string): void {
    this.write(Opcode.Text, Buffer.from(text, "utf8"));
  }

  close(): void {
    this.write(Opcode.Close, Buffer.from([0x03, 0xe8]));
    this.socket.end();
    this.ended();
  }

  private write(opcode: Opcode, data: Buffer): void {
    if (!this.closed && this.socket.writable) {
      this.socket.write(encodeFrame(opcode, data));
    }
  }

  private receive(chunk: Buffer): void {
    if (this.closed) {
      return;
    }
    try {
      for (const { opcode, data } of this.reader.push(chunk)) {
        if (opcode === Opcode.Text || opcode === Opcode.Binary) {
          this.onMessage(data.toString("utf8"));
        } else if (opcode === Opcode.Ping) {
          this.write(Opcode.Pong, data);
        } else if (opcode === Opcode.Close) {
          this.close();
        }
      }
    } catch {
      this.socket.destroy();
    }
  }

  private ended(): void {
    if (!this.closed) {
      this.closed = true;
      this.onClose();
    }
  }
}

export class RelayServer {
  /** Where the companion connects. */
  readonly companionPath = `/${randomBytes(16).toString("hex")}`;
  private readonly browserPath = `/devtools/browser/${randomUUID()}`;
  private readonly sockets = new Set<Duplex>();
  private readonly server = http.createServer((request, response) => this.answer(request, response));
  private hub: CdpHub | undefined;

  private constructor(private readonly onCompanion: ((transport: CdpTransport) => void) | undefined) {
    this.server.on("upgrade", (request: http.IncomingMessage, socket: Duplex, head: Buffer) => {
      this.upgrade(request, socket, head);
    });
    this.server.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
    });
  }

  /** Listens on `preferredPort` when it is free, else on any. */
  static async start(onCompanion?: (transport: CdpTransport) => void, preferredPort = 0): Promise<RelayServer> {
    const relay = new RelayServer(onCompanion);
    const listen = (port: number): Promise<void> =>
      new Promise((resolve, reject) => {
        relay.server.once("error", reject);
        relay.server.listen(port, "127.0.0.1", () => {
          relay.server.off("error", reject);
          resolve();
        });
      });
    await listen(preferredPort).catch(() => listen(0));
    return relay;
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  /** Opens the door for debuggers. */
  serve(hub: CdpHub): void {
    this.hub = hub;
  }

  /** Whoever knows this address controls the browser. */
  get debuggerUrl(): string {
    return `ws://127.0.0.1:${this.port}${this.browserPath}`;
  }

  dispose(): void {
    this.server.close();
    for (const socket of this.sockets) {
      socket.destroy();
    }
  }

  private answer(request: http.IncomingMessage, response: http.ServerResponse): void {
    if (!isLocalClient(request) || !this.hub || !/^\/json\/version\/?$/.test(request.url ?? "")) {
      response.writeHead(404).end();
      return;
    }
    const hub = this.hub;
    void hub
      .command<{ product?: string; protocolVersion?: string; userAgent?: string; jsVersion?: string }>("Browser.getVersion")
      .then(
        (version) => {
          response.writeHead(200, { "Content-Type": "application/json; charset=UTF-8" }).end(
            JSON.stringify({
              Browser: version.product,
              "Protocol-Version": version.protocolVersion,
              "User-Agent": version.userAgent,
              "V8-Version": version.jsVersion,
              webSocketDebuggerUrl: `ws://127.0.0.1:${this.port}/devtools/browser/not-public`,
            }),
          );
        },
        () => response.writeHead(503).end(),
      );
  }

  private upgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    // Without a handler a reset connection would end the extension host.
    socket.on("error", () => socket.destroy());
    const key = request.headers["sec-websocket-key"];
    const companion = request.url === this.companionPath ? this.onCompanion : undefined;
    const hub = request.url === this.browserPath && isLocalClient(request) ? this.hub : undefined;
    if (!key || (!companion && !hub)) {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      return;
    }
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`,
    );
    const transport = new WebSocketTransport(socket, head);
    if (companion) {
      companion(transport);
    } else if (hub) {
      transport.onMessage = (text) => hub.receiveFromClient(transport, text);
      transport.onClose = () => hub.disconnect(transport);
      hub.connect(transport);
    }
  }
}

/** Web pages always send an Origin, and a rebound DNS name shows in Host; debuggers do neither. */
function isLocalClient(request: http.IncomingMessage): boolean {
  return (
    request.headers.origin === undefined &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(request.headers.host ?? "")
  );
}
