import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { autoInsertTrigger } from "../../src/languageServer/onAutoInsertTrigger.js";

const TRIGGERS = ["'", "/", "\n"];

function insert(line: number, character: number, text: string) {
  return { range: { start: { line, character }, end: { line, character } }, text };
}

describe("autoInsertTrigger", () => {
  it("asks for the doc comment when the third slash is typed, at the caret after it", () => {
    assert.deepEqual(autoInsertTrigger(insert(2, 6, "/"), TRIGGERS), {
      ch: "/",
      position: { line: 2, character: 7 },
    });
  });

  it("treats Enter with indentation, also between braces (two line breaks), as one line break", () => {
    assert.equal(autoInsertTrigger(insert(4, 8, "\n        "), TRIGGERS)?.ch, "\n");
    assert.equal(autoInsertTrigger(insert(4, 9, "\n        \n    "), TRIGGERS)?.ch, "\n");
  });

  it("asks nothing for ordinary typing, a replaced selection, blanks or unknown triggers", () => {
    assert.equal(autoInsertTrigger(insert(1, 0, "x"), TRIGGERS), undefined);
    assert.equal(autoInsertTrigger(insert(1, 0, "   "), TRIGGERS), undefined);
    const replace = { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } }, text: "/" };
    assert.equal(autoInsertTrigger(replace, TRIGGERS), undefined);
    assert.equal(autoInsertTrigger(insert(1, 0, "/"), undefined), undefined);
  });
});
