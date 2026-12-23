// The part of RFC 6455 a server needs: handshake key and frames, without extensions. Pure.

import { createHash } from "node:crypto";

export const enum Opcode {
  Continuation = 0,
  Text = 1,
  Binary = 2,
  Close = 8,
  Ping = 9,
  Pong = 10,
}

/** Browsers send at most a few hundred MB (scripts, assemblies); more is a broken or hostile peer. */
const MAX_MESSAGE = 512 * 1024 * 1024;

export function acceptKey(key: string): string {
  return createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
}

/** One unfragmented frame. Servers send unmasked, clients (only our tests) with a mask. */
export function encodeFrame(opcode: Opcode, payload: Buffer, mask?: Buffer): Buffer {
  const { length } = payload;
  const masked = mask ? 0x80 : 0;
  let head: Buffer;
  if (length < 126) {
    head = Buffer.from([0x80 | opcode, masked | length]);
  } else if (length < 65536) {
    head = Buffer.alloc(4);
    head[1] = masked | 126;
    head.writeUInt16BE(length, 2);
  } else {
    head = Buffer.alloc(10);
    head[1] = masked | 127;
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  head[0] = 0x80 | opcode;
  return mask ? Buffer.concat([head, mask, applyMask(payload, mask)]) : Buffer.concat([head, payload]);
}

export interface Message {
  opcode: Opcode;
  data: Buffer;
}

/** Turns received bytes into whole messages; control frames may arrive between the parts of a message. */
export class FrameReader {
  private chunks: Buffer[] = [];
  private buffered = 0;
  private parts: Buffer[] = [];
  private partsLength = 0;
  private partsOpcode: Opcode | undefined;

  /** Throws on a violation of the protocol; the connection has to be ended then. */
  push(chunk: Buffer): Message[] {
    this.chunks.push(chunk);
    this.buffered += chunk.length;
    const messages: Message[] = [];
    for (let frame = this.next(); frame; frame = this.next()) {
      const message = this.assemble(frame);
      if (message) {
        messages.push(message);
      }
    }
    return messages;
  }

  private next(): { final: boolean; opcode: Opcode; data: Buffer } | undefined {
    const head = this.peek(14);
    if (head.length < 2) {
      return undefined;
    }
    if (head[0] & 0x70) {
      throw new Error("WebSocket extensions were not agreed on.");
    }
    const masked = (head[1] & 0x80) !== 0;
    let length = head[1] & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (head.length < 4) {
        return undefined;
      }
      length = head.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (head.length < 10) {
        return undefined;
      }
      length = Number(head.readBigUInt64BE(2));
      offset = 10;
    }
    if (length + this.partsLength > MAX_MESSAGE) {
      throw new Error("WebSocket message too large.");
    }
    const start = offset + (masked ? 4 : 0);
    if (this.buffered < start + length) {
      return undefined;
    }
    const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
    const payload = all.subarray(start, start + length);
    const rest = all.subarray(start + length);
    this.chunks = rest.length > 0 ? [rest] : [];
    this.buffered = rest.length;
    return {
      final: (head[0] & 0x80) !== 0,
      opcode: head[0] & 0x0f,
      data: masked ? applyMask(payload, all.subarray(offset, start)) : payload,
    };
  }

  /** The first bytes without joining everything received so far, which a large message would repeat per chunk. */
  private peek(count: number): Buffer {
    if (this.chunks.length === 0) {
      return Buffer.alloc(0);
    }
    if (this.chunks[0].length >= count) {
      return this.chunks[0].subarray(0, count);
    }
    const some: Buffer[] = [];
    let length = 0;
    for (const chunk of this.chunks) {
      some.push(chunk);
      length += chunk.length;
      if (length >= count) {
        break;
      }
    }
    return Buffer.concat(some).subarray(0, count);
  }

  private assemble(frame: { final: boolean; opcode: Opcode; data: Buffer }): Message | undefined {
    if (frame.opcode >= Opcode.Close) {
      return { opcode: frame.opcode, data: frame.data };
    }
    if (frame.opcode !== Opcode.Continuation) {
      this.parts = [];
      this.partsLength = 0;
      this.partsOpcode = frame.opcode;
    } else if (this.partsOpcode === undefined) {
      throw new Error("WebSocket continuation without a start.");
    }
    this.parts.push(frame.data);
    this.partsLength += frame.data.length;
    if (!frame.final || this.partsOpcode === undefined) {
      return undefined;
    }
    const message = { opcode: this.partsOpcode, data: this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts) };
    this.parts = [];
    this.partsLength = 0;
    this.partsOpcode = undefined;
    return message;
  }
}

function applyMask(data: Buffer, mask: Buffer): Buffer {
  const result = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i++) {
    result[i] = data[i] ^ mask[i & 3];
  }
  return result;
}
