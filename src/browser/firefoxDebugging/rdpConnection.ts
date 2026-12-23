// Firefox's remote debugging protocol, which Ladybird speaks too: JSON packets of the form
// `<bytes>:{...}` over TCP. Every packet names an actor; an actor answers its requests in order.

import type { Socket } from "node:net";

export interface RdpPacket {
  from?: string;
  to?: string;
  type?: string;
  error?: string;
  message?: string;
  [key: string]: unknown;
}

export function encodePacket(packet: RdpPacket): Buffer {
  const body = Buffer.from(JSON.stringify(packet), "utf8");
  return Buffer.concat([Buffer.from(`${body.length}:`), body]);
}

/** Cuts the byte stream into packets. */
export class PacketReader {
  private rest: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): RdpPacket[] {
    this.rest = Buffer.concat([this.rest, chunk]);
    const packets: RdpPacket[] = [];
    for (;;) {
      const colon = this.rest.indexOf(":");
      if (colon < 0) {
        return packets;
      }
      const end = colon + 1 + Number(this.rest.subarray(0, colon).toString("latin1"));
      if (!Number.isInteger(end)) {
        throw new Error("The browser sent something that is not its debugging protocol.");
      }
      if (this.rest.length < end) {
        return packets;
      }
      packets.push(JSON.parse(this.rest.subarray(colon + 1, end).toString("utf8")) as RdpPacket);
      this.rest = this.rest.subarray(end);
    }
  }
}

interface Waiting {
  /** The field that makes a packet the answer; undefined for a bare acknowledgement. */
  field: string | undefined;
  resolve: (answer: RdpPacket) => void;
  reject: (reason: Error) => void;
}

/** An acknowledgement that got lost must not hold up what comes after it. */
const ACKNOWLEDGE_TIMEOUT_MS = 3_000;
const ANSWER_TIMEOUT_MS = 8_000;

/** Sends one request after the other: the .NET debug proxy breaks when it has to handle two at once. */
export class RdpConnection {
  private last: Promise<unknown> = Promise.resolve();
  private readonly reader = new PacketReader();
  private readonly open = new Map<string, Waiting[]>();
  private closed = false;

  constructor(
    private readonly socket: Socket,
    onEvent: (packet: RdpPacket) => void,
    onClose: () => void,
  ) {
    const close = (): void => {
      if (!this.closed) {
        this.closed = true;
        const waiting = [...this.open.values()].flat();
        this.open.clear();
        waiting.forEach(({ reject }) => reject(new Error("The connection to the browser was closed.")));
        onClose();
      }
    };
    socket.on("error", () => socket.destroy());
    socket.on("close", close);
    socket.on("data", (chunk: Buffer) => {
      let packets: RdpPacket[];
      try {
        packets = this.reader.push(chunk);
      } catch {
        socket.destroy();
        return;
      }
      for (const packet of packets) {
        const waiting = this.waitingFor(packet);
        if (!waiting) {
          onEvent(packet);
        } else if (packet.error !== undefined) {
          waiting.reject(new Error(packet.message ?? packet.error));
        } else {
          waiting.resolve(packet);
        }
      }
    });
  }

  /** Asks for something; `field` is what the answer is known by. */
  ask(to: string, type: string, field: string, parameters: object = {}): Promise<RdpPacket> {
    return this.next((resolve, reject) => this.write({ to, type, ...parameters }, { field, resolve, reject }, ANSWER_TIMEOUT_MS));
  }

  /** Orders something; done once that is acknowledged or probably is. */
  async tell(to: string, type: string, parameters: object = {}): Promise<void> {
    await this.next((resolve, reject) =>
      this.write({ to, type, ...parameters }, { field: undefined, resolve, reject }, ACKNOWLEDGE_TIMEOUT_MS),
    );
  }

  private next(send: (resolve: (answer: RdpPacket) => void, reject: (reason: Error) => void) => void): Promise<RdpPacket> {
    const answer = this.last.then(() => new Promise<RdpPacket>(send));
    this.last = answer.catch(() => undefined);
    return answer;
  }

  private write(packet: RdpPacket, waiting: Waiting, timeout: number): void {
    if (this.closed) {
      waiting.reject(new Error("The connection to the browser was closed."));
      return;
    }
    const to = packet.to ?? "";
    this.open.set(to, [...(this.open.get(to) ?? []), waiting]);
    setTimeout(() => {
      if (this.remove(to, waiting)) {
        if (waiting.field === undefined) {
          waiting.resolve({});
        } else {
          waiting.reject(new Error("The browser did not answer."));
        }
      }
    }, timeout).unref();
    this.socket.write(encodePacket(packet));
  }

  private waitingFor(packet: RdpPacket): Waiting | undefined {
    const from = packet.from ?? "";
    const bare = packet.type === undefined && Object.keys(packet).length === 1;
    const waiting = this.open
      .get(from)
      ?.find(({ field }) => packet.error !== undefined || (field === undefined ? bare : field in packet));
    return waiting && this.remove(from, waiting) ? waiting : undefined;
  }

  private remove(actor: string, waiting: Waiting): boolean {
    const all = this.open.get(actor) ?? [];
    this.open.set(actor, all.filter((other) => other !== waiting));
    return all.includes(waiting);
  }

  close(): void {
    this.socket.destroy();
  }
}
