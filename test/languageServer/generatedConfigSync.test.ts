import * as assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { GeneratedConfigSync, isCutPath } from "../../src/languageServer/generatedConfigSync.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A Razor project in a folder called `name`, and a clock that `at` hooks into. */
function project(name: string, at: Record<number, () => void> = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "cse-config-sync-"));
  roots.push(root);
  const web = path.join(root, name, "Web");
  const config = path.join(web, "obj", "Debug", "net10.0", "Web.GeneratedMSBuildEditorConfig.editorconfig");
  mkdirSync(path.dirname(config), { recursive: true });
  mkdirSync(path.join(web, "Components"));
  writeFileSync(path.join(web, "Web.csproj"), "");
  const start = 1_000_000_000;
  let now = start;
  const notified: { at: number; files: string[] }[] = [];
  const write = (time: number): void => {
    writeFileSync(config, "");
    utimesSync(config, (start + time) / 1000, (start + time) / 1000);
  };
  write(-60_000);
  const sync = new GeneratedConfigSync({
    readdir: (folder) => readdir(folder, { withFileTypes: true }),
    modified: (file) => stat(file).then((one) => one.mtimeMs, () => undefined),
    notify: (files) => notified.push({ at: now - start, files }),
    sleep: (ms) => {
      now += ms;
      at[now - start]?.();
      return Promise.resolve();
    },
    now: () => now,
  });
  return { sync, notified, config, write, component: path.join(web, "Components", "New.razor"), elapsed: () => now - start };
}

describe("GeneratedConfigSync", () => {
  it("reports the generated file once each time it is rewritten", async () => {
    const one = project("C# Projects", { 500: () => one.write(500), 2000: () => one.write(2000) });
    await one.sync.componentCreated(one.component);
    assert.deepEqual(one.notified, [
      { at: 500, files: [one.config] },
      { at: 2000, files: [one.config] },
    ]);
  });

  it("reports a file rewritten before the first look", async () => {
    const one = project("a;b");
    one.write(100);
    await one.sync.componentCreated(one.component);
    assert.equal(one.notified.length, 1);
  });

  it("reports nothing when the file stays as it is, and stops looking", async () => {
    const one = project("C#");
    await one.sync.componentCreated(one.component);
    assert.deepEqual(one.notified, []);
    assert.equal(one.elapsed(), 30_000);
  });

  it("looks longer when another component follows, and watches a project once", async () => {
    let second: Promise<void> | undefined;
    const one = project("C#", {
      20_000: () => (second = one.sync.componentCreated(one.component)),
      40_000: () => one.write(40_000),
    });
    await one.sync.componentCreated(one.component);
    await second;
    assert.deepEqual(one.notified.map(({ at }) => at), [40_000]);
  });

  it("stops when disposed", async () => {
    const one = project("C#", { 500: () => one.sync.dispose(), 1000: () => one.write(1000) });
    await one.sync.componentCreated(one.component);
    assert.deepEqual(one.notified, []);
    assert.equal(one.elapsed(), 500);
  });

  it("leaves other folders alone", async () => {
    const one = project("Projects", { 500: () => one.write(500) });
    await one.sync.componentCreated(one.component);
    assert.deepEqual(one.notified, []);
    assert.equal(one.elapsed(), 0);
    assert.equal(isCutPath("/home/me/Projects"), false);
  });
});
