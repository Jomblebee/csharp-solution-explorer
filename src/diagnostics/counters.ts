import { subscribe, type EventSubscription } from "./diagnosticPort.js";
import type { EventKind, Reader } from "./netTrace.js";

/** The runtime's own counters, which it reports once per second. */

export interface CounterValue {
  name: string;
  /** The mean of the interval, or what was added in it. */
  value: number;
  kind: "mean" | "increment";
}

const INCREMENT_FIELD = Buffer.from("Increment\0", "utf16le");

export function readCounter(event: EventKind, payload: Reader): CounterValue | undefined {
  if (event.name !== "EventCounters") {
    return undefined;
  }
  const kind = event.fields.includes(INCREMENT_FIELD) ? "increment" : "mean";
  const name = payload.text();
  payload.text(); // display name
  if (kind === "increment") {
    payload.text(); // time scale
  }
  return { name, value: payload.double(), kind };
}

export function subscribeToCounters(port: string, onCounter: (counter: CounterValue) => void): EventSubscription {
  const source = { provider: "System.Runtime", keywords: 0xffff_ffffn, argument: "EventCounterIntervalSec=1", bufferSize: 16 };
  return subscribe(port, source, (event, payload) => {
    const counter = readCounter(event, payload);
    if (counter) {
      onCounter(counter);
    }
  });
}
