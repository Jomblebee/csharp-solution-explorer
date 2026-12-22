// How often the extension's busy spots run and how long they take, for the performance run
// (test/perf/): counts and times per name, and how long the extension host's event loop was blocked.
// Nothing is logged or shown; the run reads the numbers through an internal command. Recording a
// step costs two clock reads and a map lookup.

import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";

export interface PerfEntry {
  /** How often it ran. */
  count: number;
  /** Time spent in it, all runs together. */
  totalMs: number;
  /** The longest single run. */
  maxMs: number;
}

export interface PerfSnapshot {
  /** Since the last reset. */
  elapsedMs: number;
  entries: Record<string, PerfEntry>;
  /**
   * How long the extension host's event loop was blocked (how late its timers ran): while it is
   * blocked, nothing else in the extension host runs (language features, other extensions). Absent
   * until the first reset.
   */
  eventLoopDelay?: { maxMs: number; p99Ms: number; meanMs: number };
}

const entries = new Map<string, PerfEntry>();
let since = performance.now();
let loop: IntervalHistogram | undefined;
/** How often the event loop is sampled; a sample is at least this late, so it is taken off. */
const LOOP_RESOLUTION_MS = 10;

function add(name: string, ms: number, times = 1): void {
  const entry = entries.get(name);
  if (entry) {
    entry.count += times;
    entry.totalMs += ms;
    entry.maxMs = Math.max(entry.maxMs, ms);
  } else {
    entries.set(name, { count: times, totalMs: ms, maxMs: ms });
  }
}

/** Runs `fn` and records how long it took under `name`. */
export function timed<T>(name: string, fn: () => T): T {
  const start = performance.now();
  try {
    return fn();
  } finally {
    add(name, performance.now() - start);
  }
}

/** Like `timed`, for work that awaits: the time includes the waiting. */
export async function timedAsync<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await fn();
  } finally {
    add(name, performance.now() - start);
  }
}

/** Counts `times` occurrences of `name`, without a time. */
export function count(name: string, times = 1): void {
  add(name, 0, times);
}

/** Starts counting afresh, and starts watching the event loop. */
export function resetPerfStats(): void {
  entries.clear();
  since = performance.now();
  loop?.disable();
  loop = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION_MS });
  loop.enable();
}

export function perfSnapshot(): PerfSnapshot {
  const ms = (ns: number): number => Math.max(0, Math.round(ns / 1e4) / 100 - LOOP_RESOLUTION_MS);
  return {
    elapsedMs: Math.round(performance.now() - since),
    entries: Object.fromEntries([...entries].map(([name, entry]) => [name, { ...entry }])),
    eventLoopDelay: loop ? { maxMs: ms(loop.max), p99Ms: ms(loop.percentile(99)), meanMs: ms(loop.mean) } : undefined,
  };
}
