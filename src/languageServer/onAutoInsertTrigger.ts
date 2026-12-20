/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), src/lsptoolshost/autoInsert/onAutoInsert.ts: the part that
// decides whether a typed change asks Roslyn for an auto-insert edit. Free of `vscode` so it is
// unit-tested; onAutoInsert.ts does the rest.

/** One content change of a `textDocument/didChange` notification, with its range. */
export interface TypedChange {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  text: string;
}

/** What to send in `textDocument/_vs_onAutoInsert`: the trigger character and the caret after the change. */
export interface AutoInsertTrigger {
  ch: string;
  position: { line: number; character: number };
}

/**
 * The auto-insert trigger for a typed change, or `undefined` when the change asks for none: only a
 * plain insertion (empty, single-line range) whose text, without blanks, is one of the server's
 * trigger characters (`/` for `///`, `\n` for Enter) counts. Enter between braces inserts two line
 * breaks plus indentation; that still counts as one `\n`.
 */
export function autoInsertTrigger(
  change: TypedChange,
  triggerCharacters: readonly string[] | undefined,
): AutoInsertTrigger | undefined {
  if (!triggerCharacters) {
    return undefined;
  }
  const { start, end } = change.range;
  if (start.line !== end.line || start.character !== end.character) {
    return undefined;
  }
  // Drop every whitespace character except the line break.
  let ch = change.text.replace(/[^\S\n]+/g, "");
  if (ch.length === 0) {
    return undefined;
  }
  if (ch.trim() === "") {
    ch = "\n";
  }
  if (!triggerCharacters.includes(ch)) {
    return undefined;
  }
  // The server expects the caret as it stands after the change; like Microsoft's client, this moves
  // along the start line by the inserted text's length.
  return { ch, position: { line: start.line, character: start.character + change.text.length } };
}
