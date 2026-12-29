// C# identifiers as the specification defines them: not only ASCII. JavaScript's `\w` and `\b` are
// ASCII-only even with the `u` flag, so searches need their own boundaries.

const START = "\\p{L}\\p{Nl}_";

/** The characters of an identifier, for use inside a character class of a `u` regex. */
export const IDENTIFIER_PART = `${START}\\p{Mn}\\p{Mc}\\p{Nd}\\p{Pc}\\p{Cf}`;

const IDENTIFIER = new RegExp(`^[${START}][${IDENTIFIER_PART}]*$`, "u");
const VALID_START = new RegExp(`^[${START}]`, "u");
const INVALID_PART = new RegExp(`[^${IDENTIFIER_PART}]`, "gu");

/** Whether `name` is a C# identifier (no verbatim `@`, no generic arity). */
export function isCsharpIdentifier(name: string): boolean {
  return IDENTIFIER.test(name);
}

/** A folder or project name as part of a namespace, the way Visual Studio writes it: `my-app` is `my_app`. */
export function toCsharpIdentifier(name: string): string {
  const cleaned = name.replace(INVALID_PART, "_");
  return VALID_START.test(cleaned) ? cleaned : `_${cleaned}`;
}

/** Whether `name` can be a Razor component: an identifier that starts with an uppercase letter. */
export function isRazorComponentName(name: string): boolean {
  return /^\p{Lu}/u.test(name) && isCsharpIdentifier(name);
}
