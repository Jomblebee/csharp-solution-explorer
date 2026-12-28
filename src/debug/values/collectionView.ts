// The items of the common collections, read from their fields. Asking a collection for its items
// (`numbers[0]`, an enumerator) would run code in the program, which only showing a variable must not.
// A type whose fields look different than expected has no view and is shown as netcoredbg does.

import type { DapRequest } from "../dapRequests.js";
import { arrayLength } from "./lengthExpression.js";

export interface Variable {
  name: string;
  value: string;
  type?: string;
  evaluateName?: string;
  variablesReference: number;
  namedVariables?: number;
  indexedVariables?: number;
  presentationHint?: { attributes?: string[] };
}

export interface CollectionItem {
  variable: Variable;
  /** Where netcoredbg can change the item; absent when a change would break the collection. */
  target?: { variablesReference: number; name: string };
}

export interface CollectionView {
  count: number;
  items: (start: number, count: number) => Promise<CollectionItem[]>;
}

const COLLECTION = /^\{System\.Collections\.Generic\.(List|Queue|Stack|Dictionary|HashSet)<.*>\}$/;
/** The fields to read. They come first; asking for more would run the properties after them. */
const FIELD_COUNT = { List: 2, Queue: 4, Stack: 2, Dictionary: 6, HashSet: 6 };
/** The fields of one entry of a Dictionary or HashSet. */
const ENTRY_FIELD_COUNT = 4;
/** Finding the gaps in a Dictionary takes two requests each; one with more gaps is left as it is. */
const MAX_GAPS = 1_000;

/** Reads `count` children of a variable from `start` on, or fails. */
type Read = (variablesReference: number, start: number, count: number) => Promise<Variable[]>;

export async function openCollection(request: DapRequest, value: string, variablesReference: number): Promise<CollectionView | undefined> {
  const kind = COLLECTION.exec(value)?.[1] as keyof typeof FIELD_COUNT | undefined;
  if (!kind) {
    return undefined;
  }
  const read: Read = async (reference, start, count) => {
    if (reference === 0 || count === 0) {
      return []; // An empty array has no reference.
    }
    const answer = await request("variables", { variablesReference: reference, start, count });
    if (!answer.success) {
      throw new Error(answer.message ?? "The value cannot be read.");
    }
    return answer.body?.variables as Variable[];
  };
  try {
    const fields = new Map((await read(variablesReference, 0, FIELD_COUNT[kind])).map((field) => [field.name, field]));
    return kind === "Dictionary" || kind === "HashSet" ? openEntries(read, fields) : openArray(read, fields, kind);
  } catch {
    return undefined;
  }
}

type Fields = Map<string, Variable>;

function field(fields: Fields, name: string): Variable {
  const found = fields.get(name);
  if (!found) {
    throw new Error(`No field ${name}`);
  }
  return found;
}

function numberField(fields: Fields, name: string): number {
  const value = Number(field(fields, name).value);
  if (!Number.isInteger(value)) {
    throw new Error(`${name} is no number`);
  }
  return value;
}

function openArray(read: Read, fields: Fields, kind: "List" | "Queue" | "Stack"): CollectionView {
  const count = numberField(fields, "_size");
  const array = field(fields, kind === "List" ? "_items" : "_array");
  const head = kind === "Queue" ? numberField(fields, "_head") : 0;
  const capacity = arrayLength(array.value) ?? 0;
  if (capacity < count) {
    throw new Error("The array is smaller than its content");
  }
  // A queue goes around the end of its array, and the top of a stack is the last one in its.
  const slotOf = (index: number): number => (kind === "Stack" ? count - 1 - index : kind === "Queue" ? (head + index) % capacity : index);
  return {
    count,
    items: async (start, wanted) => {
      const slots = range(start, Math.min(count, start + wanted)).map(slotOf);
      const bySlot = await readSlots(read, array.variablesReference, slots);
      return slots.map((slot, i) => {
        const variable = bySlot.get(slot) as Variable;
        const evaluateName = kind === "List" ? array.evaluateName?.replace(/\._items$/, `[${slot}]`) : variable.evaluateName;
        return {
          variable: { ...variable, name: `[${start + i}]`, evaluateName },
          target: { variablesReference: array.variablesReference, name: variable.name },
        };
      });
    },
  };
}

function openEntries(read: Read, fields: Fields): CollectionView | undefined {
  const used = numberField(fields, "_count");
  const gapCount = numberField(fields, "_freeCount");
  const firstGap = numberField(fields, "_freeList");
  const entries = field(fields, "_entries");
  if (gapCount > MAX_GAPS) {
    return undefined;
  }
  const readEntry = async (entry: Variable): Promise<Fields> =>
    new Map((await read(entry.variablesReference, 0, ENTRY_FIELD_COUNT)).map((part) => [part.name.toLowerCase(), part]));
  /** Removed entries keep their place in the array; .NET links them so that it can use them again. */
  const findGaps = async (): Promise<Set<number>> => {
    const gaps = new Set<number>();
    for (let slot = firstGap; gaps.size < gapCount; ) {
      if (slot < 0 || gaps.has(slot)) {
        throw new Error("The gaps cannot be found.");
      }
      gaps.add(slot);
      const [entry] = await read(entries.variablesReference, slot, 1);
      slot = -3 - numberField(await readEntry(entry), "next");
    }
    return gaps;
  };
  let gaps: Promise<Set<number>> | undefined;
  return {
    count: used - gapCount,
    items: async (start, wanted) => {
      gaps ??= findGaps();
      const free = await gaps;
      const slots = range(0, used)
        .filter((slot) => !free.has(slot))
        .slice(start, start + wanted);
      const bySlot = await readSlots(read, entries.variablesReference, slots);
      const names = new Set<string>();
      const all = await Promise.all(slots.map((slot) => readEntry(bySlot.get(slot) as Variable)));
      return all.map((entry, i) => entryItem(entry, start + i, (bySlot.get(slots[i]) as Variable).variablesReference, names));
    },
  };
}

function entryItem(entry: Fields, index: number, entryReference: number, names: Set<string>): CollectionItem {
  const value = field(entry, "value");
  const key = entry.get("key");
  if (!key) {
    return { variable: { ...value, name: `[${index}]` } };
  }
  // netcoredbg shows a character with its number: 99 'c'
  const keyText = key.type === "char" ? key.value.replace(/^\d+ /, "") : key.value;
  // Different objects can look the same, and VS Code names the item to change by its name only.
  const name = names.has(`[${keyText}]`) ? `[${keyText}] (${index})` : `[${keyText}]`;
  names.add(name);
  const evaluateName =
    key.type === "string" || key.type === "int" ? value.evaluateName?.replace(/\._entries\[\d+\]\.value$/, `[${keyText}]`) : value.evaluateName;
  return { variable: { ...value, name, evaluateName }, target: { variablesReference: entryReference, name: value.name } };
}

/** The elements of an array at the given places, with one request for each unbroken run of them. */
async function readSlots(read: Read, variablesReference: number, slots: number[]): Promise<Map<number, Variable>> {
  const sorted = [...slots].sort((a, b) => a - b);
  const runs: { start: number; count: number }[] = [];
  for (const slot of sorted) {
    const last = runs.at(-1);
    if (last && last.start + last.count === slot) {
      last.count++;
    } else {
      runs.push({ start: slot, count: 1 });
    }
  }
  const elements = (await Promise.all(runs.map(({ start, count }) => read(variablesReference, start, count)))).flat();
  if (elements.length !== sorted.length) {
    throw new Error("The items cannot be read.");
  }
  return new Map(sorted.map((slot, i) => [slot, elements[i]]));
}

const range = (start: number, end: number): number[] => Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
