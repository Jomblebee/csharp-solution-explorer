import { subscribe } from "./diagnosticPort.js";
import type { EventKind, Reader } from "./netTrace.js";

/**
 * What the objects of a program are and how much memory they take. Asked for these events, the runtime runs a
 * full garbage collection and lists every object that is left, as `dotnet-gcdump` has it do.
 */

/** GC, Type, GCHeapDump, GCHeapCollect and GCHeapAndTypeNames. */
const KEYWORDS = 0x198_0001n;
const GC_START = 1;
const GC_STOP = 2;
const BULK_TYPE = 15;
const BULK_NODE = 18;
const BULK_EDGE = 19;
const FULL = 2;
const BLOCKING = 0;
const BULK_HEADER = 10;

export interface TypeUse {
  /** The full name, e.g. `System.Collections.Generic.List<Shop.Order>`. */
  name: string;
  /** Without namespaces, e.g. `List<Order>`. */
  shortName: string;
  count: number;
  /** Bytes of the objects themselves, without what they refer to. */
  size: number;
}

export interface HeapSnapshot {
  /** The largest first. */
  types: TypeUse[];
  count: number;
  size: number;
}

const UNKNOWN = "(unknown)";

export class HeapSnapshotReader {
  private readonly uses = new Map<number, { count: number; size: number }>();
  private collection: number | undefined;
  /** How many references the listed objects have, less those that were listed. */
  private missingReferences = 0;
  private chunks = 0;

  /** `names` keeps the types' names for the next snapshot: the program does not always repeat them. */
  constructor(private readonly names: Map<number, string>) {}

  /** Takes the next event; returns the snapshot with the last one. */
  add({ id }: EventKind, payload: Reader): HeapSnapshot | undefined {
    if (id === GC_START) {
      const [number, depth] = [payload.int32(), payload.int32()];
      payload.int32(); // reason
      if (depth === FULL && payload.int32() === BLOCKING) {
        this.collection = number;
      }
    } else if (id === BULK_TYPE) {
      this.readTypes(payload);
    } else if (id === BULK_NODE) {
      this.readObjects(payload);
    } else if (id === BULK_EDGE) {
      payload.int32(); // chunk
      this.missingReferences -= payload.int32();
    } else if (id === GC_STOP && this.collection !== undefined && payload.int32() === this.collection && this.chunks > 0) {
      // A program whose buffer is full drops events without a word, and the numbers would be wrong.
      if (this.missingReferences !== 0) {
        throw new Error("the program has too many objects to list them all");
      }
      return this.result();
    }
    return undefined;
  }

  private readTypes(payload: Reader): void {
    const count = payload.int32();
    payload.int16(); // runtime
    for (let i = 0; i < count; i++) {
      const id = payload.int64();
      payload.skip(17); // module, name id, flags, element type
      this.names.set(id, payload.text());
      payload.skip(payload.int32() * 8); // type arguments, which the name has too
    }
  }

  private readObjects(payload: Reader): void {
    payload.int32(); // chunk
    this.chunks++;
    const count = payload.int32();
    payload.int16(); // runtime
    // The address is as wide as the program's pointers.
    const address = (payload.buffer.length - BULK_HEADER) / count - 24;
    for (let i = 0; i < count; i++) {
      payload.skip(address);
      const size = payload.int64();
      const type = payload.int64();
      this.missingReferences += payload.int64();
      const use = this.uses.get(type);
      if (use) {
        use.count++;
        use.size += size;
      } else {
        this.uses.set(type, { count: 1, size });
      }
    }
  }

  private result(): HeapSnapshot {
    const types = new Map<string, TypeUse>();
    let count = 0;
    let size = 0;
    for (const [id, use] of this.uses) {
      const runtimeName = this.names.get(id) || UNKNOWN;
      const name = csharpName(runtimeName);
      const type = types.get(name) ?? { name, shortName: csharpName(runtimeName.replace(NAMESPACE, "")), count: 0, size: 0 };
      type.count += use.count;
      type.size += use.size;
      types.set(name, type);
      count += use.count;
      size += use.size;
    }
    return { types: [...types.values()].sort((a, b) => b.size - a.size), count, size };
  }
}

/** In a name of the runtime, where a nested type follows a plus sign instead. */
const NAMESPACE = /(?:[^\s.,+[\]`]+\.)+(?=[^\s.])/g;

/** ``List`1[Shop.Order+Line]`` as C# writes it: `List<Shop.Order.Line>`. */
export function csharpName(name: string): string {
  let result = "";
  // Whether each open bracket is one of type arguments; the others are arrays.
  const generic: boolean[] = [];
  for (let i = 0; i < name.length; i++) {
    const char = name[i];
    if (char === "[") {
      const isArray = name[i + 1] === "]" || name[i + 1] === "," || name[i + 1] === "*";
      generic.push(!isArray);
      result += isArray ? "[" : "<";
    } else if (char === "]") {
      result += generic.pop() ? ">" : "]";
    } else if (char === ",") {
      result += generic.at(-1) ? ", " : ",";
    } else {
      result += char === "+" ? "." : char;
    }
  }
  return result.replace(/`\d+/g, "");
}

/** MB the program may use while it lists its objects; it takes only what it needs. */
const BUFFER_SIZE = 1024;

/** Without a name even though all are kept: another tool had the program name them. The next time it does again. */
const ATTEMPTS = 3;

/** Has the program behind `port` list its objects. It stands still meanwhile. */
export async function takeHeapSnapshot(port: string, names: Map<number, string>, signal: AbortSignal): Promise<HeapSnapshot> {
  for (let attempt = 1; ; attempt++) {
    const snapshot = await listObjects(port, names, signal);
    if (attempt === ATTEMPTS || !snapshot.types.some((type) => type.name === UNKNOWN)) {
      return snapshot;
    }
  }
}

async function listObjects(port: string, names: Map<number, string>, signal: AbortSignal): Promise<HeapSnapshot> {
  signal.throwIfAborted();
  const reader = new HeapSnapshotReader(names);
  let snapshot: HeapSnapshot | undefined;
  const source = { provider: "Microsoft-Windows-DotNETRuntime", keywords: KEYWORDS, bufferSize: BUFFER_SIZE };
  const subscription = subscribe(port, source, (event, payload) => {
    if (!snapshot && (snapshot = reader.add(event, payload))) {
      subscription.stop();
    }
  });
  const stop = (): void => subscription.stop();
  signal.addEventListener("abort", stop);
  try {
    await subscription.done;
  } finally {
    signal.removeEventListener("abort", stop);
  }
  if (!snapshot) {
    throw new Error("the program ended or was stopped meanwhile");
  }
  return snapshot;
}
