import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { selectTests } from "./suite/harness.js";

const tests = [
  { name: "the language server loads", scenario: "mscsharp" as const, setup: true },
  { name: "Hover returns documentation", scenario: "mscsharp" as const },
  { name: "Triple slash inserts doc comment", scenario: "mscsharp" as const },
  { name: "the start page shows", scenario: "several" as const },
];
const names = (list: { name: string }[]) => list.map((t) => t.name);

describe("selectTests", () => {
  it("keeps the scenario's setup test when the name filter picks another test", () => {
    assert.deepEqual(names(selectTests(tests, "Triple slash", "mscsharp")), [
      "the language server loads",
      "Triple slash inserts doc comment",
    ]);
  });

  it("runs every test of the scenario, in order, without a filter", () => {
    assert.deepEqual(names(selectTests(tests, "", "mscsharp")), names(tests.slice(0, 3)));
  });

  it("never takes another scenario's tests, setup or not", () => {
    assert.deepEqual(names(selectTests(tests, "", "several")), ["the start page shows"]);
  });
});
