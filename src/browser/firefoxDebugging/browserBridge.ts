// Stands between the .NET debug proxy and the browser. The proxy mixes up the pages of one connection
// and forgets to close the ones it has given up, which would keep the page stopped. So the bridge allows
// one connection at a time and ends it with its page; firefoxDebugger.ts then connects again.

import * as net from "node:net";
import { encodePacket, PacketReader, type RdpPacket } from "./rdpConnection.js";

export interface Translator {
  /** What goes on to the browser, and what the proxy is answered at once. */
  toBrowser(packet: RdpPacket): { forward?: RdpPacket; answer?: RdpPacket };
  toProxy(packet: RdpPacket): RdpPacket[];
}

const NOTHING_TO_TRANSLATE: Translator = {
  toBrowser: (packet) => ({ forward: packet }),
  toProxy: (packet) => [packet],
};

const RUNTIME_QUESTION = "INTERNAL.mono_wasm_runtime_is_ready";

/** With this flag the page stops before any C# of the app, so breakpoints in start-up code can be set. */
function stopAtStart(packet: RdpPacket): RdpPacket {
  return packet.type === "evaluateJSAsync" && String(packet.text).includes(RUNTIME_QUESTION)
    ? { ...packet, text: `globalThis.dotnetDebugger = true, ${String(packet.text)}` }
    : packet;
}

export async function startBrowserBridge(
  browserPort: number,
  events: {
    /** The page was closed or replaced; the proxy does not tell. */
    pageGone: () => void;
    /** The proxy has found the page's .NET runtime and now reads its assemblies. */
    runtimeFound: () => void;
  },
  createTranslator: () => Translator = () => NOTHING_TO_TRANSLATE,
): Promise<{ port: number; dispose: () => void }> {
  let endCurrent = (): void => {};
  const server = net.createServer((proxy) => {
    endCurrent();
    const browser = net.connect(browserPort, "127.0.0.1");
    const translator = createTranslator();
    const end = (): void => {
      proxy.destroy();
      browser.destroy();
    };
    endCurrent = end;
    const send = (to: net.Socket, packet: RdpPacket): void => {
      if (!to.destroyed) {
        to.write(encodePacket(packet));
      }
    };
    const receive = (from: net.Socket, onPacket: (packet: RdpPacket) => void): void => {
      const reader = new PacketReader();
      from.on("data", (chunk: Buffer) => {
        try {
          reader.push(chunk).forEach(onPacket);
        } catch {
          end();
        }
      });
      from.on("error", end);
      from.on("close", end);
    };
    receive(proxy, (packet) => {
      const { forward, answer } = translator.toBrowser(stopAtStart(packet));
      if (forward) {
        send(browser, forward);
      }
      if (answer) {
        send(proxy, answer);
      }
    });
    receive(browser, (packet) => {
      if (packet.type === "target-destroyed-form" && (packet.target as { isTopLevelTarget?: boolean } | undefined)?.isTopLevelTarget !== false) {
        end();
        events.pageGone();
        return;
      }
      if (packet.type === "evaluationResult" && packet.result === true && String(packet.input).includes(RUNTIME_QUESTION)) {
        events.runtimeFound();
      }
      translator.toProxy(packet).forEach((translated) => send(proxy, translated));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: (server.address() as net.AddressInfo).port,
    dispose: () => {
      server.close();
      endCurrent();
    },
  };
}
