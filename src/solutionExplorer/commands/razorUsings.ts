// The half of "Adjust Namespaces" that Roslyn leaves out: its refactoring changes C# files only, so a
// `@using` in `_Imports.razor` would go on naming the old namespace and break the build. Pure.

import { escapeRegExp } from "../../shared/regExp.js";
import { blankCommentsAndStrings } from "./typeDeclaration.js";

/** `types` have moved from one namespace to another. */
export interface MovedTypes {
  from: string;
  to: string;
  types: string[];
}

const TYPE = /\b(?:class|interface|struct|enum|record(?:\s+(?:class|struct))?)\s+(@?[\p{L}_][\p{L}\p{N}_]*)/gu;
const DECLARED = /\bnamespace\s+([\p{L}_@][\p{L}\p{N}_@.]*)/gu;

/** The names of the types a C# file declares. */
export function declaredTypes(code: string): string[] {
  return [...new Set([...blankCommentsAndStrings(code).matchAll(TYPE)].map((match) => match[1]))];
}

/** The namespaces a C# file declares. */
export function declaredNamespaces(code: string): string[] {
  return code.includes("namespace") ? [...blankCommentsAndStrings(code).matchAll(DECLARED)].map((match) => match[1]) : [];
}

/** Whether `name` exists when these are the declared namespaces: also as the parent of one of them. */
export function namespaceExists(name: string, declared: Iterable<string>): boolean {
  return [...declared].some((one) => one === name || one.startsWith(`${name}.`));
}

/**
 * The text of a `.razor` or `.cshtml` file after the moves. A `@using` of an old namespace gets the new
 * one beside it, and goes when `exists` says that the old one is gone. `Old.Type` becomes `New.Type`.
 */
export function updateRazorNamespaces(text: string, moves: MovedTypes[], exists: (namespace: string) => boolean): string {
  let result = text;
  for (const { from, to, types } of moves) {
    for (const type of types) {
      const qualified = new RegExp(`(?<![\\p{L}\\p{N}_.])${escapeRegExp(from)}\\.${escapeRegExp(type)}(?![\\p{L}\\p{N}_])`, "gu");
      result = result.replace(qualified, `${to}.${type}`);
    }
  }
  for (const from of new Set(moves.map((move) => move.from))) {
    const line = new RegExp(`^([ \\t]*@using[ \\t]+)${escapeRegExp(from)}([ \\t]*;?[ \\t]*)(\\r?\\n|$)`, "mu");
    const match = line.exec(result);
    if (!match) {
      continue;
    }
    const [whole, before, after, end] = match;
    const added = [...new Set(moves.filter((move) => move.from === from).map((move) => move.to))].filter((to) => !uses(result, to));
    const names = [...(exists(from) ? [from] : []), ...added];
    const eol = end || (text.includes("\r\n") ? "\r\n" : "\n");
    const lines = names.map((name) => `${before}${name}${after}`).join(eol);
    result = result.slice(0, match.index) + (lines && lines + end) + result.slice(match.index + whole.length);
  }
  return result;
}

const uses = (text: string, namespace: string): boolean =>
  new RegExp(`^[ \\t]*@using[ \\t]+${escapeRegExp(namespace)}[ \\t]*;?[ \\t]*\\r?$`, "mu").test(text);
