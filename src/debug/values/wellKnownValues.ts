// Dates, times and Guids as text instead of `{System.DateTime}`, computed from their fields: no code
// of the program runs for it.

import type { DapRequest } from "../dapRequests.js";

const TICKS_PER_SECOND = 10_000_000n;
const TICKS_PER_DAY = 86_400n * TICKS_PER_SECOND;
/** From year 1, where .NET starts counting, to 1970, where JavaScript does. */
const DAYS_TO_1970 = 719_162n;
/** The upper two bits of a DateTime hold its kind. */
const TICKS_MASK = (1n << 62n) - 1n;

type Fields = Record<string, string>;

interface WellKnownType {
  /** How many fields come before the first property; reading a property would run its code. */
  fields: number;
  text: (fields: Fields) => string;
}

const pad = (value: bigint, digits = 2): string => value.toString().padStart(digits, "0");

function dateText(days: bigint): string {
  return new Date(Number(days - DAYS_TO_1970) * 86_400_000).toISOString().slice(0, 10);
}

function timeText(ticks: bigint): string {
  const seconds = ticks / TICKS_PER_SECOND;
  const fraction = pad(ticks % TICKS_PER_SECOND, 7).replace(/0+$/, "");
  return `${pad(seconds / 3600n)}:${pad((seconds / 60n) % 60n)}:${pad(seconds % 60n)}${fraction && `.${fraction}`}`;
}

function dateTimeText(ticks: bigint): string {
  return `${dateText(ticks / TICKS_PER_DAY)} ${timeText(ticks % TICKS_PER_DAY)}`;
}

function timeSpanText(ticks: bigint): string {
  const size = ticks < 0n ? -ticks : ticks;
  const days = size / TICKS_PER_DAY;
  return `${ticks < 0n ? "-" : ""}${days > 0n ? `${days}.` : ""}${timeText(size % TICKS_PER_DAY)}`;
}

function guidText(fields: Fields): string {
  // netcoredbg shows the parts as signed numbers.
  const hex = (name: string, bits: number): string => toHex(BigInt.asUintN(bits, BigInt(fields[name])), bits / 4);
  const bytes = (names: string): string => [...names].map((name) => hex(`_${name}`, 8)).join("");
  return `${hex("_a", 32)}-${hex("_b", 16)}-${hex("_c", 16)}-${bytes("de")}-${bytes("fghijk")}`;
}

const toHex = (value: bigint, digits: number): string => value.toString(16).padStart(digits, "0");

const TYPES: Record<string, WellKnownType> = {
  "{System.DateTime}": {
    fields: 1,
    text: ({ _dateData }) => {
      const data = BigInt(_dateData);
      return dateTimeText(data & TICKS_MASK) + (data >> 62n === 1n ? " UTC" : "");
    },
  },
  "{System.DateOnly}": { fields: 1, text: ({ _dayNumber }) => dateText(BigInt(_dayNumber)) },
  "{System.TimeOnly}": { fields: 1, text: ({ _ticks }) => timeText(BigInt(_ticks)) },
  "{System.TimeSpan}": { fields: 1, text: ({ _ticks }) => timeSpanText(BigInt(_ticks)) },
  "{System.Guid}": { fields: 11, text: guidText },
};

/** The text for a value netcoredbg shows as `value`; undefined when it is no such type. */
export async function wellKnownText(request: DapRequest, value: string, variablesReference: number): Promise<string | undefined> {
  const type = Object.hasOwn(TYPES, value) ? TYPES[value] : undefined;
  if (!type) {
    return undefined;
  }
  const { body } = await request("variables", { variablesReference, start: 0, count: type.fields });
  const variables = (body?.variables ?? []) as { name: string; value: string }[];
  try {
    return type.text(Object.fromEntries(variables.map((variable) => [variable.name, variable.value])));
  } catch {
    return undefined; // Another version of .NET with other fields.
  }
}
