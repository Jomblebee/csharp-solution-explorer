// Pure helpers for the Razor formatting delegation in `razorEndpoints.ts`. Kept free of `vscode` so
// they are testable: the structural position/range/edit shapes here are read-compatible with
// `vscode.Position`/`Range`/`TextEdit`, so the handlers can pass real editor objects straight in.
// Protocol background: docs/razor-formatting.md.

export interface Pos {
  line: number;
  character: number;
}
export interface Range {
  start: Pos;
  end: Pos;
}
export interface TextEditLike {
  range: Range;
  newText: string;
}
export interface FormattingOptionsLike {
  tabSize?: number;
  insertSpaces?: boolean;
  [key: string]: unknown;
}

const DEFAULT_TAB_SIZE = 4;

/**
 * Normalizes the `FormattingOptions` the server forwarded into something the HTML formatter can use.
 * Roslyn omits `tabSize` on some paths and sends `0` on others, and a tab size of zero makes the HTML
 * formatter emit garbage. Unknown keys ride along — `vscode.FormattingOptions` has an index
 * signature, so `trimTrailingWhitespace` and friends stay meaningful.
 */
export function toEditorFormattingOptions(
  raw: FormattingOptionsLike | undefined,
): FormattingOptionsLike & { tabSize: number; insertSpaces: boolean } {
  const tabSize = raw?.tabSize;
  return {
    ...raw,
    tabSize: typeof tabSize === "number" && Number.isInteger(tabSize) && tabSize > 0 ? tabSize : DEFAULT_TAB_SIZE,
    insertSpaces: raw?.insertSpaces ?? true,
  };
}

/**
 * Line count and last-line length of the projected HTML text. Measured from the string rather than
 * from a `vscode.TextDocument` so the formatting handlers stay testable, and because the projected
 * buffer is what the server checksummed — reopening it as a document could race an update.
 */
export function documentExtent(text: string): { lineCount: number; lastLineLength: number } {
  const lines = text.split(/\r\n|\r|\n/);
  return { lineCount: lines.length, lastLineLength: lines[lines.length - 1].length };
}

/**
 * The range covering a whole document. Document formatting goes through the *range* formatter — see
 * the handler in `razorEndpoints.ts` for why — so it needs an explicit full-document range.
 */
export function wholeDocumentRange(lineCount: number, lastLineLength: number): Range {
  const lastLine = Math.max(0, lineCount - 1);
  return {
    start: { line: 0, character: 0 },
    end: { line: lastLine, character: lineCount === 0 ? 0 : lastLineLength },
  };
}

/** Narrows editor text edits to the plain LSP shape, dropping extras like `newEol`. */
export function toLspTextEdits(edits: readonly TextEditLike[]): TextEditLike[] {
  return edits.map((edit) => ({
    range: {
      start: { line: edit.range.start.line, character: edit.range.start.character },
      end: { line: edit.range.end.line, character: edit.range.end.character },
    },
    newText: edit.newText,
  }));
}

/**
 * Clamps edit positions to the end of the document. VS Code's HTML language service sometimes
 * returns an end position past the end of the buffer (microsoft/vscode#175298); the Razor server
 * applies these edits to the `.razor` source, where an out-of-range position throws.
 *
 * Only the last line's length is known here, so positions on earlier lines pass through untouched —
 * the overrun upstream reports is always at the document end.
 */
export function sanitizeTextEdits(
  edits: readonly TextEditLike[],
  lineCount: number,
  lastLineLength: number,
): TextEditLike[] {
  const end = wholeDocumentRange(lineCount, lastLineLength).end;
  const clamp = (position: Pos): Pos => {
    if (position.line > end.line) {
      return { ...end };
    }
    if (position.line === end.line && position.character > end.character) {
      return { line: end.line, character: end.character };
    }
    return { line: position.line, character: position.character };
  };
  return edits.map((edit) => ({
    range: { start: clamp(edit.range.start), end: clamp(edit.range.end) },
    newText: edit.newText,
  }));
}
