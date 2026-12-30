import type { CounterValue } from "./counters.js";
import type { HeapSnapshot, TypeUse } from "./heapSnapshot.js";

/** What the program used in one second. A program that stands at a breakpoint reports nothing, so it takes no time. */
export interface Sample {
  /** MB of the whole process. */
  memory: number;
  /** MB of the objects the garbage collector manages. */
  heap: number;
  /** Percent of all processors. */
  cpu: number;
  /** Garbage collections, and how many of them went through all objects. */
  collections: number;
  fullCollections: number;
}

/** A list of all objects, and what changed since the one before it. */
export interface Snapshot {
  /** Counts on over the run, also when older ones are gone. */
  number: number;
  /** The sample it was taken after. */
  at: number;
  count: number;
  size: number;
  /** Bytes more or less than in the snapshot before; missing in the first. */
  change?: number;
  types: Array<TypeUse & { change?: number }>;
}

export type RunStatus = "waiting" | "running" | "paused" | "ended" | "unavailable";

/** An hour. Longer runs keep the last one. */
export const MAX_SAMPLES = 3600;

/** Each lists all types of the program. */
export const MAX_SNAPSHOTS = 10;

/** Everything known about one debugged program. */
export class DiagnosticsRun {
  samples: Sample[] = [];
  /** Where in `samples` the program stood still. */
  breaks: number[] = [];
  status: RunStatus = "waiting";
  snapshots: Snapshot[] = [];
  private counters = new Map<string, number>();

  constructor(readonly name: string) {}

  /** The counters of one interval arrive one by one, in the same order; `cpu-usage` twice means the next has begun. */
  add({ name, value }: CounterValue): Sample | undefined {
    const complete = this.counters.has(name) ? this.complete() : undefined;
    this.counters.set(name, value);
    return complete;
  }

  /** Ends the interval; returns its sample when there is one. */
  complete(): Sample | undefined {
    const read = (name: string): number => this.counters.get(name) ?? 0;
    if (!this.counters.has("working-set") || !this.counters.has("cpu-usage")) {
      return undefined;
    }
    // The count of a younger generation includes the collections of the older ones.
    const sample: Sample = {
      memory: read("working-set"),
      heap: read("gc-heap-size"),
      cpu: Math.min(100, Math.max(0, read("cpu-usage"))),
      collections: read("gen-0-gc-count"),
      fullCollections: read("gen-2-gc-count"),
    };
    this.counters = new Map();
    this.samples.push(sample);
    if (this.samples.length > MAX_SAMPLES) {
      this.samples.shift();
      this.breaks = this.breaks.map((at) => at - 1).filter((at) => at >= 0);
      this.snapshots.forEach((snapshot) => (snapshot.at = Math.max(0, snapshot.at - 1)));
    }
    return sample;
  }

  addSnapshot({ types, count, size }: HeapSnapshot): void {
    const before = this.snapshots.at(-1);
    const sizes = new Map(before?.types.map((type) => [type.name, type.size]));
    this.snapshots.push({
      number: (before?.number ?? 0) + 1,
      at: Math.max(0, this.samples.length - 1),
      count,
      size,
      change: before && size - before.size,
      types: types.map((type) => ({ ...type, change: before && type.size - (sizes.get(type.name) ?? 0) })),
    });
    if (this.snapshots.length > MAX_SNAPSHOTS) {
      this.snapshots.shift();
    }
  }

  pause(): void {
    this.status = "paused";
    if (this.breaks.at(-1) !== this.samples.length) {
      this.breaks.push(this.samples.length);
    }
  }
}
