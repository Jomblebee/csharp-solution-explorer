import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { childrenOf, parsePs } from "../../src/debug/childProcesses.js";

test("only the running children of the process are listed", () => {
  const text = "  10     1 Ss\n  11    10 S+\n  12    10 Z\n  13    11 R\n 100   101 S\n\n";
  assert.deepEqual(parsePs(text, 10), [11]);
  assert.deepEqual(parsePs(text, 1), [10]);
});

test("a started process is found while it runs", async () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  const ended = new Promise((resolve) => child.on("exit", resolve));
  assert.ok((await childrenOf(process.pid)).includes(child.pid as number));
  child.kill();
  await ended;
  assert.ok(!(await childrenOf(process.pid)).includes(child.pid as number));
});
