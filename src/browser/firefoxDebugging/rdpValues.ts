// How a C# value looks in the packets of the .NET debug proxy, and in VS Code. Pure.

/** A plain JSON value, or a description of anything else. */
export type RdpValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | { type?: string; class?: string; value?: unknown; description?: string; actor?: string };

export function displayValue(value: RdpValue): string {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value !== "object" || value === null) {
    return String(value ?? null);
  }
  if (value.type === "null") {
    return "null";
  }
  return String(value.value ?? value.description ?? value.class ?? "");
}

/** The actor to ask for the members; undefined when there are none. A `function` is a property with a getter. */
export function expandable(value: RdpValue): string | undefined {
  return typeof value === "object" && value !== null && value.type !== "null" && value.type !== "function" ? value.actor : undefined;
}
