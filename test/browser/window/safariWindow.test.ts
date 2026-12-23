import * as assert from "node:assert/strict";
import { test } from "node:test";
import { SafariOutput } from "../../../src/browser/window/safariWindow.js";

test("reads the messages of the opening script, also when they arrive in pieces", () => {
  const output = new SafariOutput();
  assert.deepEqual(output.push("window 48"), []);
  assert.deepEqual(output.push("213 true\nopen\nop"), [{ type: "window", id: "48213", started: true }]);
  assert.deepEqual(output.push("en\nclosed\n"), [{ type: "closed" }]);
});

test("tells a page in an older window from an error", () => {
  const output = new SafariOutput();
  assert.deepEqual(output.push("tab\n"), [{ type: "tab" }]);
  assert.deepEqual(output.push("0:99: execution error: Not authorized to send Apple events to Safari. (-1743)\n"), []);
});
