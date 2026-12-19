// Razor formatting delegation: the pure half. The forwarded handlers in razorEndpoints.ts are thin
// adapters around these, so everything worth asserting lives here — see docs/razor-formatting.md.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  documentExtent,
  sanitizeTextEdits,
  toEditorFormattingOptions,
  toLspTextEdits,
  wholeDocumentRange,
} from "../../../src/languageServer/razor/formattingSupport.js";

describe("toEditorFormattingOptions", () => {
  it("falls back to four spaces when the server sends no options", () => {
    assert.deepEqual(toEditorFormattingOptions(undefined), { tabSize: 4, insertSpaces: true });
  });

  it("passes a sane tabSize through", () => {
    assert.deepEqual(toEditorFormattingOptions({ tabSize: 2, insertSpaces: false }), {
      tabSize: 2,
      insertSpaces: false,
    });
  });

  // Roslyn omits or zeroes tabSize on some paths, and tabSize 0 makes the HTML formatter emit junk.
  for (const tabSize of [0, -1, 2.5, Number.NaN]) {
    it(`clamps a tabSize of ${tabSize} to the default`, () => {
      assert.equal(toEditorFormattingOptions({ tabSize }).tabSize, 4);
    });
  }

  it("keeps unknown options, which FormattingOptions allows", () => {
    const options = toEditorFormattingOptions({ tabSize: 2, trimTrailingWhitespace: true });
    assert.equal(options.trimTrailingWhitespace, true);
  });

  it("does not mutate the request object", () => {
    const raw = { tabSize: 0 };
    toEditorFormattingOptions(raw);
    assert.deepEqual(raw, { tabSize: 0 });
  });
});

describe("documentExtent", () => {
  it("measures a multi-line document", () => {
    assert.deepEqual(documentExtent("<div>\n  <p/>\n</div>"), { lineCount: 3, lastLineLength: 6 });
  });

  it("measures a single line", () => {
    assert.deepEqual(documentExtent("<br/>"), { lineCount: 1, lastLineLength: 5 });
  });

  it("counts the empty line after a trailing newline", () => {
    assert.deepEqual(documentExtent("<br/>\n"), { lineCount: 2, lastLineLength: 0 });
  });

  it("treats CRLF as one line break", () => {
    assert.deepEqual(documentExtent("a\r\nbb"), { lineCount: 2, lastLineLength: 2 });
  });

  it("reports one empty line for an empty document", () => {
    assert.deepEqual(documentExtent(""), { lineCount: 1, lastLineLength: 0 });
  });
});

describe("wholeDocumentRange", () => {
  it("spans from the start to the end of the last line", () => {
    assert.deepEqual(wholeDocumentRange(3, 12), {
      start: { line: 0, character: 0 },
      end: { line: 2, character: 12 },
    });
  });

  it("collapses to the origin for an empty document", () => {
    assert.deepEqual(wholeDocumentRange(0, 0), {
      start: { line: 0, character: 0 },
      end: { line: 0, character: 0 },
    });
  });
});

describe("toLspTextEdits", () => {
  it("converts structurally, so vscode.TextEdit[] and plain objects both work", () => {
    const edits = [{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } }, newText: "  " }];
    assert.deepEqual(toLspTextEdits(edits), [
      { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } }, newText: "  " },
    ]);
  });

  it("drops any extra properties a vscode.TextEdit carries", () => {
    const edits = [
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        newText: "x",
        newEol: 1,
      },
    ];
    assert.deepEqual(Object.keys(toLspTextEdits(edits)[0]).sort(), ["newText", "range"]);
  });

  it("maps an empty list to an empty list", () => {
    assert.deepEqual(toLspTextEdits([]), []);
  });
});

// Workaround for https://github.com/microsoft/vscode/issues/175298 — the HTML language service
// sometimes returns an end position past the end of the document, which throws when applied.
describe("sanitizeTextEdits", () => {
  const edit = (endLine: number, endCharacter: number) => ({
    range: { start: { line: 0, character: 0 }, end: { line: endLine, character: endCharacter } },
    newText: "x",
  });

  it("leaves an in-bounds edit alone", () => {
    assert.deepEqual(sanitizeTextEdits([edit(1, 3)], 3, 10), [edit(1, 3)]);
  });

  it("clamps an end line past the last line to the end of the document", () => {
    assert.deepEqual(sanitizeTextEdits([edit(9, 2)], 3, 10), [edit(2, 10)]);
  });

  it("clamps an end character past the end of the last line", () => {
    assert.deepEqual(sanitizeTextEdits([edit(2, 99)], 3, 10), [edit(2, 10)]);
  });

  it("leaves an over-long character on a line that is not the last one", () => {
    // We only know the length of the last line, so mid-document positions are passed through.
    assert.deepEqual(sanitizeTextEdits([edit(1, 99)], 3, 10), [edit(1, 99)]);
  });

  it("clamps the start position too", () => {
    const broken = {
      range: { start: { line: 7, character: 0 }, end: { line: 8, character: 0 } },
      newText: "x",
    };
    assert.deepEqual(sanitizeTextEdits([broken], 3, 10), [
      { range: { start: { line: 2, character: 10 }, end: { line: 2, character: 10 } }, newText: "x" },
    ]);
  });

  it("maps an empty list to an empty list", () => {
    assert.deepEqual(sanitizeTextEdits([], 3, 10), []);
  });
});
