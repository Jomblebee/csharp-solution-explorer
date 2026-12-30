/**
 * Reads the counters out of a "nettrace" stream, the format in which a .NET program reports its events
 * (https://github.com/microsoft/perfview/blob/main/src/TraceEvent/EventPipe/NetTraceFormat_v5.md, versions 4 and 5).
 * Only what counters need is decoded; stacks and everything else are skipped.
 */

export interface CounterValue {
  name: string;
  /** The mean of the interval, or what was added in it. */
  value: number;
  kind: "mean" | "increment";
}

/** Object tags of the format's container. */
const NULL_REFERENCE = 1;
const BEGIN_OBJECT = 5;
const END_OBJECT = 6;

const MAGIC = Buffer.from("Nettrace");
const SERIALIZER = Buffer.from("!FastSerialization.1");
const INCREMENT_FIELD = Buffer.from("Increment\0", "utf16le");
/** Far above any block the runtime writes; a larger one means the stream was misread. */
const MAX_BLOCK = 64 * 1024 * 1024;

class NeedMore extends Error {}

/** Reads forward in a buffer and throws `NeedMore` at its end. */
class Reader {
  constructor(
    readonly buffer: Buffer,
    public at = 0,
  ) {}

  private take(length: number): number {
    const start = this.at;
    if (length < 0 || start + length > this.buffer.length) {
      throw new NeedMore();
    }
    this.at += length;
    return start;
  }

  skip(length: number): void {
    this.take(length);
  }

  bytes(length: number): Buffer {
    const start = this.take(length);
    return this.buffer.subarray(start, start + length);
  }

  byte(): number {
    return this.buffer[this.take(1)];
  }

  int16(): number {
    return this.buffer.readInt16LE(this.take(2));
  }

  int32(): number {
    return this.buffer.readInt32LE(this.take(4));
  }

  double(): number {
    return this.buffer.readDoubleLE(this.take(8));
  }

  /** A number in 7-bit groups. Ids and lengths fit; wider ones (times, threads) are only skipped over. */
  varint(): number {
    let result = 0;
    let factor = 1;
    for (;;) {
      const byte = this.byte();
      result += (byte & 0x7f) * factor;
      if (byte < 0x80) {
        return result;
      }
      factor *= 128;
    }
  }

  /** A UTF-16 text that ends with a zero character. */
  text(): string {
    const start = this.at;
    while (this.int16() !== 0) {
      // on to the end
    }
    return this.buffer.toString("utf16le", start, this.at - 2);
  }
}

export class NetTraceReader {
  private buffer = Buffer.alloc(0);
  /** How much of the stream is before `buffer`: blocks are aligned to the start of the stream. */
  private offset = 0;
  private started = false;
  /** The events that carry counters, by metadata id. */
  private readonly counters = new Map<number, CounterValue["kind"]>();

  constructor(private readonly onCounter: (counter: CounterValue) => void) {}

  /** Takes the next piece of the stream, of any size. Throws when it is no nettrace stream. */
  push(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    try {
      for (;;) {
        const reader = new Reader(this.buffer);
        if (!this.started) {
          this.readStart(reader);
          this.started = true;
        } else if (!this.readObject(reader)) {
          return;
        }
        this.offset += reader.at;
        this.buffer = this.buffer.subarray(reader.at);
      }
    } catch (error) {
      if (!(error instanceof NeedMore)) {
        throw error;
      }
    }
  }

  private readStart(reader: Reader): void {
    if (!reader.bytes(MAGIC.length).equals(MAGIC) || reader.int32() !== SERIALIZER.length || !reader.bytes(SERIALIZER.length).equals(SERIALIZER)) {
      throw new Error("not a nettrace stream of version 4 or 5");
    }
  }

  /** Reads one object; false at the end of the stream. */
  private readObject(reader: Reader): boolean {
    const tag = reader.byte();
    if (tag === NULL_REFERENCE) {
      return false;
    }
    expect(tag, BEGIN_OBJECT);
    expect(reader.byte(), BEGIN_OBJECT);
    expect(reader.byte(), NULL_REFERENCE);
    reader.skip(8); // version, minimum reader version
    const name = reader.bytes(reader.int32()).toString("latin1");
    expect(reader.byte(), END_OBJECT);
    if (name === "Trace") {
      reader.skip(48);
    } else {
      const size = reader.int32();
      if (size < 0 || size > MAX_BLOCK) {
        throw new Error(`a ${name} of ${size} bytes`);
      }
      reader.skip((4 - ((this.offset + reader.at) % 4)) % 4);
      const block = reader.bytes(size);
      if (name === "MetadataBlock" || name === "EventBlock") {
        // Wait for the end of the object before reporting anything, or its events would be reported twice.
        expect(reader.byte(), END_OBJECT);
        this.readBlock(block, name === "MetadataBlock");
        return true;
      }
    }
    expect(reader.byte(), END_OBJECT);
    return true;
  }

  private readBlock(block: Buffer, isMetadata: boolean): void {
    const reader = new Reader(block);
    const headerSize = reader.int16();
    const compressed = (reader.int16() & 1) !== 0;
    if (!compressed) {
      throw new Error("uncompressed event headers");
    }
    reader.at = headerSize;
    // A header only names what changed since the one before it.
    let metadataId = 0;
    let size = 0;
    while (reader.at < block.length) {
      const flags = reader.byte();
      if (flags & 1) {
        metadataId = reader.varint();
      }
      if (flags & 2) {
        reader.varint(); // sequence number
        reader.varint(); // capture thread
        reader.varint(); // processor
      }
      if (flags & 4) {
        reader.varint(); // thread
      }
      if (flags & 8) {
        reader.varint(); // stack
      }
      reader.varint(); // time
      reader.skip((flags & 16 ? 16 : 0) + (flags & 32 ? 16 : 0)); // activity ids
      if (flags & 128) {
        size = reader.varint();
      }
      const payload = new Reader(reader.bytes(size));
      if (isMetadata) {
        this.readMetadata(payload);
      } else {
        const kind = this.counters.get(metadataId);
        if (kind) {
          this.readCounter(payload, kind);
        }
      }
    }
  }

  private readMetadata(payload: Reader): void {
    const id = payload.int32();
    payload.text(); // provider
    payload.int32(); // event id
    if (payload.text() === "EventCounters") {
      this.counters.set(id, payload.buffer.includes(INCREMENT_FIELD) ? "increment" : "mean");
    }
  }

  private readCounter(payload: Reader, kind: CounterValue["kind"]): void {
    const name = payload.text();
    payload.text(); // display name
    if (kind === "increment") {
      payload.text(); // time scale
    }
    this.onCounter({ name, value: payload.double(), kind });
  }
}

function expect(tag: number, wanted: number): void {
  if (tag !== wanted) {
    throw new Error(`tag ${tag} instead of ${wanted}`);
  }
}
