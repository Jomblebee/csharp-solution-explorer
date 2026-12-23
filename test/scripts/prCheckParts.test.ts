import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  baseImage, dotnetChannel, duration, exitCode, failureLines, linuxResults, linuxStepLog, parseArgs, PARTS, summary, type Result,
} from "../../scripts/prCheck/parts.js";

describe("parseArgs", () => {
  it("runs everything by default and downloads nothing unasked", () => {
    const options = parseArgs([]);
    assert.deepEqual(options.parts, PARTS);
    assert.equal(options.chosen, false);
    assert.equal(options.download, false);
  });

  it("takes single parts and groups, in the usual order and once each", () => {
    assert.deepEqual(parseArgs(["linux:ui", "codeql", "quick", "lint"]).parts, ["types", "lint", "unit", "notices", "codeql", "linux:ui"]);
    assert.deepEqual(parseArgs(["linux"]).parts, ["linux:unit", "linux:integration", "linux:ui", "linux:vsix"]);
  });

  it("reads the options", () => {
    const options = parseArgs(["linux:ui", "--ui", "tree: New", "--cpus", "1.5", "--base", "abc", "--download", "--all-languages"]);
    assert.deepEqual(
      [options.uiFilter, options.cpus, options.base, options.download, options.allLanguages, options.chosen],
      ["tree: New", 1.5, "abc", true, true, true],
    );
  });

  it("refuses what it does not know", () => {
    for (const args of [["windows"], ["constructor"], ["--cpus"], ["--cpus", "0"], ["--cpus", "many"], ["--ui", "--download"]]) {
      assert.throws(() => parseArgs(args), /npm run pr:check/, args.join(" "));
    }
  });
});

describe("summary and exitCode", () => {
  const results: Result[] = [
    { part: "types", state: "ok", seconds: 4.2 },
    { part: "linux:ui", state: "gap", note: "Docker is not running" },
  ];

  it("names what was not checked, which is not a pass", () => {
    assert.equal(summary(results), "✔ types          4s\n! linux:ui           Docker is not running\n\nIncomplete, not checked: linux:ui");
    assert.equal(exitCode(results), 2);
  });

  it("a failure wins, a part with nothing to do is fine", () => {
    assert.equal(exitCode([...results, { part: "ui", state: "failed" }]), 1);
    assert.match(summary([...results, { part: "ui", state: "failed" }]), /\nFailed: ui$/);
    assert.equal(exitCode([results[0], { part: "codeql", state: "skipped" }]), 0);
  });

  it("writes durations", () => {
    assert.deepEqual([0.4, 59.4, 59.6, 185].map(duration), ["0s", "59s", "1m 00s", "3m 05s"]);
  });
});

describe("failureLines", () => {
  it("takes the failed checks with their message", () => {
    const log = "ok   tree: New (1s)\nFAIL tree: Copy\n     Timed out\n     Screenshot: x.png\nok   tree: Cut (1s)\n\n1 passed, 1 failed\n  failed: tree: Copy\n";
    assert.deepEqual(failureLines(log), ["FAIL tree: Copy", "     Timed out", "     Screenshot: x.png", "  failed: tree: Copy"]);
  });

  it("falls back to the end of the log", () => {
    assert.deepEqual(failureLines("a\nb\nc\n", 2), ["b", "c"]);
  });
});

describe("the Linux container's results", () => {
  const log = "── install: npm ci\n::pr-check install ok 9\n── unit: npm test\nfine\n::pr-check unit ok 12\n── ui: npm run test:ui\nFAIL x\n::pr-check ui failed 170\n";

  it("reads the marker lines; a step without one did not finish", () => {
    assert.deepEqual(linuxResults(log, ["linux:unit", "linux:ui", "linux:vsix"]), [
      { part: "linux:unit", state: "ok", seconds: 12 },
      { part: "linux:ui", state: "failed", seconds: 170 },
      { part: "linux:vsix", state: "failed", note: "did not run to its end" },
    ]);
    assert.deepEqual(linuxResults("::pr-check install failed 3\n", ["linux:unit"]), [{ part: "linux:unit", state: "failed", note: "npm ci failed" }]);
  });

  it("cuts out the log of one step", () => {
    assert.equal(linuxStepLog(log, "linux:ui"), "── ui: npm run test:ui\nFAIL x\n");
  });
});

describe("dotnetChannel", () => {
  it("reads the one .NET SDK of integration.yml", () => {
    assert.match(dotnetChannel(readFileSync(join(__dirname, "..", "..", ".github", "workflows", "integration.yml"), "utf8")), /^\d+\.\d+$/);
  });

  it("refuses none or several", () => {
    assert.throws(() => dotnetChannel("jobs:\n"), /found: none/);
    assert.throws(() => dotnetChannel("  dotnet-version: 9.0.x\n  dotnet-version: 10.0.x\n"), /9.0, 10.0/);
  });
});

describe("baseImage", () => {
  it("fills in the .NET channel of the real Dockerfile", () => {
    const dockerfile = readFileSync(join(__dirname, "..", "..", "scripts", "prCheck", "linux", "Dockerfile"), "utf8");
    assert.match(baseImage(dockerfile, "10.0"), /^mcr\.microsoft\.com\/dotnet\/sdk:10\.0-[a-z]+$/);
  });
});
