// The .NET debug proxy expects a Firefox. Ladybird speaks the same protocol with small differences,
// which this evens out.

import type { RdpPacket } from "./rdpConnection.js";
import type { Translator } from "./browserBridge.js";

interface ThreadState {
  state?: string;
  why?: object;
  frame?: { actor?: string };
}

/** One per connection. */
export class LadybirdTranslator implements Translator {
  private thread: string | undefined;
  /** The function the page is stopped in. */
  private pausedIn: string | undefined;
  /** The proxy expects a page's evaluations to be counted from 0; Ladybird counts on over connections. */
  private evaluations = 0;
  private readonly numbers = new Map<string, string>();

  /** What goes on to the browser, and what the proxy is answered at once. */
  toBrowser(packet: RdpPacket): { forward?: RdpPacket; answer?: RdpPacket } {
    if (packet.to === undefined) {
      // A note of the proxy to itself, which Firefox ignores.
      return {};
    }
    if (packet.type === "setBreakpoint" || packet.type === "removeBreakpoint") {
      // C# breakpoints live in the .NET runtime. The browser is told out of habit, and Ladybird refuses.
      return { answer: { from: packet.to } };
    }
    if (packet.type !== "evaluateJSAsync") {
      return { forward: packet };
    }
    // Ladybird evaluates in a stopped page only when told in which of its frames; else after it goes on.
    // Nor does it answer when the expression throws, as the proxy's do before the runtime is loaded.
    const request: RdpPacket = { ...packet, text: `(() => { try { return (${String(packet.text)}\n); } catch { return undefined; } })()` };
    delete request.options;
    return { forward: this.pausedIn === undefined ? request : { ...request, frameActor: this.pausedIn } };
  }

  toProxy(packet: RdpPacket): RdpPacket[] {
    if (packet.type === "frameUpdate") {
      return [];
    }
    if (packet.type === "target-available-form") {
      this.thread = (packet.target as { threadActor?: string } | undefined)?.threadActor;
      this.pausedIn = undefined;
      this.evaluations = 0;
      this.numbers.clear();
    }
    if (packet.type === "resources-available-array" && Array.isArray(packet.array)) {
      const groups = packet.array as [string, ThreadState[]][];
      const states = groups.filter(([kind]) => kind === "thread-state").flatMap(([, resources]) => resources);
      const others = groups.filter(([kind]) => kind !== "thread-state");
      return [...states.map((state) => this.threadState(state)), ...(others.length > 0 ? [{ ...packet, array: others }] : [])];
    }
    if (typeof packet.resultID === "string") {
      // `server0-console9-4` where Firefox has `<time>-4`. The id comes twice, first alone, then with the result.
      const id = this.numbers.get(packet.resultID) ?? `0-${this.evaluations++}`;
      if (packet.type === "evaluationResult") {
        this.numbers.delete(packet.resultID);
      } else {
        this.numbers.set(packet.resultID, id);
      }
      return [{ ...packet, resultID: id }];
    }
    return [packet];
  }

  /** In Firefox the thread itself reports this. */
  private threadState({ state, why, frame }: ThreadState): RdpPacket {
    this.pausedIn = state === "paused" ? frame?.actor : undefined;
    return state === "paused" ? { type: "paused", why, frame, from: this.thread } : { type: "resumed", from: this.thread };
  }
}
