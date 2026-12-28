import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { usableStartupHook } from "../../../src/debug/externalTerminal/startupHook.js";

describe("usableStartupHook", () => {
  let dir: string;
  let hook: string;
  let program: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "cse-hook-"));
    [hook, program] = [path.join(dir, "hook.dll"), path.join(dir, "App.dll")];
    writeFileSync(hook, "");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const configure = (configProperties: object): void =>
    writeFileSync(path.join(dir, "App.runtimeconfig.json"), JSON.stringify({ runtimeOptions: { configProperties } }, null, 2));

  it("is used by a program that says nothing about hooks, or allows them", async () => {
    assert.equal(await usableStartupHook(hook, program), hook);
    configure({ "System.StartupHookProvider.IsSupported": true, "System.GC.Server": false });
    assert.equal(await usableStartupHook(hook, program), hook);
  });

  it("is left out for a program that has hooks switched off", async () => {
    configure({ "System.StartupHookProvider.IsSupported": false });
    assert.equal(await usableStartupHook(hook, program), undefined);
  });

  it("is left out when .NET could not load it, which would end the program", async () => {
    assert.equal(await usableStartupHook(path.join(dir, "missing.dll"), program), undefined);
    const split = path.join(dir, `a${path.delimiter}b`);
    mkdirSync(split);
    writeFileSync(path.join(split, "hook.dll"), "");
    assert.equal(await usableStartupHook(path.join(split, "hook.dll"), program), undefined);
  });
});
