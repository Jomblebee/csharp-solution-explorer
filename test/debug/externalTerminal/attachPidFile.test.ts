import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isProcessAlive, parsePidFileContents, takePid, TerminalFailedError } from "../../../src/debug/externalTerminal/attachPidFile.js";

describe("parsePidFileContents", () => {
  it("parses a plain integer", () => {
    assert.equal(parsePidFileContents("1234"), 1234);
  });

  it("trims trailing newlines and CRLF (Windows Out-File)", () => {
    assert.equal(parsePidFileContents("5678\r\n"), 5678);
    assert.equal(parsePidFileContents("5678\n"), 5678);
    assert.equal(parsePidFileContents("  5678  "), 5678);
  });

  it("rejects non-numeric content", () => {
    assert.equal(parsePidFileContents(""), undefined);
    assert.equal(parsePidFileContents("not a pid"), undefined);
    assert.equal(parsePidFileContents("123abc"), undefined);
  });

  it("rejects zero and negative numbers", () => {
    assert.equal(parsePidFileContents("0"), undefined);
    assert.equal(parsePidFileContents("-42"), undefined);
  });

  it("rejects decimals", () => {
    assert.equal(parsePidFileContents("12.5"), undefined);
  });
});

describe("takePid", () => {
  const scriptDir = (): string => mkdtempSync(path.join(os.tmpdir(), "cse-attach-"));

  it("reads the pid and removes the script's directory", async () => {
    const dir = scriptDir();
    writeFileSync(path.join(dir, "pid.txt"), "1234\n");
    assert.equal(await takePid(path.join(dir, "pid.txt"), 1000, 10), 1234);
    assert.ok(!existsSync(dir));
  });

  it("fails when the script never ran, and removes the directory all the same", async () => {
    const dir = scriptDir();
    await assert.rejects(takePid(path.join(dir, "pid.txt"), 30, 10), /Timed out/);
    assert.ok(!existsSync(dir));
  });

  it("gives up at once when the terminal failed", async () => {
    const dir = scriptDir();
    const started = Date.now();
    await assert.rejects(
      takePid(path.join(dir, "pid.txt"), 10_000, 10, () => "zutty crashed (SIGSEGV)"),
      (err) => err instanceof TerminalFailedError && err.message === "zutty crashed (SIGSEGV)",
    );
    assert.ok(Date.now() - started < 5_000);
    assert.ok(!existsSync(dir));
  });

  it("takes the pid of a program that ended at once with an error, and its terminal with it", async () => {
    const dir = scriptDir();
    writeFileSync(path.join(dir, "pid.txt"), "1234\n");
    assert.equal(await takePid(path.join(dir, "pid.txt"), 1000, 10, () => "foot ended with exit code 1"), 1234);
  });
});

describe("isProcessAlive", () => {
  it("tells a running process from one that has ended", () => {
    assert.ok(isProcessAlive(process.pid));
    assert.ok(!isProcessAlive(spawnSync(process.execPath, ["-e", ""]).pid));
  });
});
