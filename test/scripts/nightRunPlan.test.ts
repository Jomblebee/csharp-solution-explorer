import { test } from "node:test";
import assert from "node:assert/strict";
import { failedTests, parseArgs, report, rounds, type RoundResult } from "../../scripts/nightRun/plan.js";

test("night run: arguments", () => {
  assert.deepEqual(parseArgs([]), { editors: ["minimum", "vscodium"], rounds: 3, fast: false });
  assert.deepEqual(parseArgs(["1.100.0", "--rounds", "5", "--grep", "Nested files", "--fast", "1.100.0"]), {
    editors: ["1.100.0"],
    rounds: 5,
    grep: "Nested files",
    fast: true,
  });
  assert.throws(() => parseArgs(["--rounds", "0"]), /whole number/);
  assert.throws(() => parseArgs(["--rounds"]), /needs a value/);
  assert.throws(() => parseArgs(["codium"]), /Unknown argument "codium"/);
});

test("night run: every editor has its turn before the next round", () => {
  const order = rounds(parseArgs(["--rounds", "2"])).map(({ editor, round }) => `${editor} ${round}`);
  assert.deepEqual(order, ["minimum 1", "vscodium 1", "minimum 2", "vscodium 2"]);
});

test("night run: failed tests come from the output, each once", () => {
  const log = "  ✔ fine (3 ms)\n  ✘ Rename (without a server) works (64002 ms)\r\n      Error: ✘ no\n  ✘ Rename (without a server) works (5 ms)\n";
  assert.deepEqual(failedTests(log), ["Rename (without a server) works"]);
});

test("night run: the report counts per test and names the logs", () => {
  const result = (editor: string, round: number, ...failed: string[]): RoundResult => ({
    editor, round, passed: failed.length === 0, seconds: 61, failedTests: failed, log: `${editor}-${round}.log`,
  });
  const text = report([result("minimum", 1, "A"), result("vscodium", 1), result("minimum", 2, "B", "A")], 6);
  assert.match(text, /✘ minimum, round 1 {2}1m 01s\n✔ vscodium, round 1/);
  assert.match(text, /A: failed in 2 of 3\n {2}minimum, round 1: minimum-1\.log\n {2}minimum, round 2: minimum-2\.log\n\nB: failed in 1 of 3/);
  assert.match(text, /Failed tests: 2 \(3 of 6 rounds so far\)\.$/);

  assert.match(report([result("minimum", 1)], 1), /\n\nNo test failed\.$/);
  assert.match(report([{ ...result("minimum", 1), passed: false }], 1), /the run itself did\): failed in 1 of 1/);
});
