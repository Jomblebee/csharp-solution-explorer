import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHitCondition, parseLogMessage } from "../../../src/debug/breakpoints/breakpointRules.js";

const stops = (text: string): number[] => {
  const condition = parseHitCondition(text);
  assert.ok(condition, `'${text}' was refused`);
  return Array.from({ length: 12 }, (_, i) => i + 1).filter(condition);
};

test("hit conditions stop at the hits they name", () => {
  assert.deepEqual(stops("5"), [5]);
  assert.deepEqual(stops("==5"), [5]);
  assert.deepEqual(stops("= 5"), [5]);
  assert.deepEqual(stops(">5"), [6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(stops(" >= 5 "), [5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(stops("<5"), [1, 2, 3, 4]);
  assert.deepEqual(stops("<=5"), [1, 2, 3, 4, 5]);
  assert.deepEqual(stops("%5"), [5, 10]);
});

test("anything else is no hit condition", () => {
  for (const text of ["", "x", "5x", "-1", "!=5", "%0", "5.5", "i == 5", ">"]) {
    assert.equal(parseHitCondition(text), undefined, text);
  }
});

const parsed = (message: string): string[] => parseLogMessage(message).map((p) => (p.expression ? `<${p.text}>` : p.text));

test("log messages are split at their expressions", () => {
  assert.deepEqual(parsed("plain"), ["plain"]);
  assert.deepEqual(parsed("i is {i}!"), ["i is ", "<i>", "!"]);
  assert.deepEqual(parsed("{a}{ b.C }"), ["<a>", "<b.C>"]);
});

test("braces in a log message can be escaped, nested, quoted or left open", () => {
  assert.deepEqual(parsed("\\{i\\} = {i}"), ["{i} = ", "<i>"]);
  assert.deepEqual(parsed('{map["}"]} {map[\'}\']}'), ['<map["}"]>', " ", "<map['}']>"]);
  assert.deepEqual(parsed("{f({1})}"), ["<f({1})>"]);
  assert.deepEqual(parsed("open {i"), ["open {i"]);
  assert.deepEqual(parsed("{} } C:\\temp\\x"), ["{} } C:\\temp\\x"]);
});
