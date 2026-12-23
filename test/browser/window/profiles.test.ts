import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { Browser } from "../../../src/browser/types.js";
import { claimProfile, profileName, profileRoot } from "../../../src/browser/window/profiles.js";

const chrome: Browser = { id: "chrome", name: "Chrome", family: "chromium", executable: "/usr/bin/google-chrome" };

test("every browser and workspace has its own profile", () => {
  const names = [
    profileName(chrome, "file:///a"),
    profileName(chrome, "file:///b"),
    profileName({ ...chrome, id: "custom:My Browser" }, "file:///a"),
    profileName({ ...chrome, id: "custom:My-Browser" }, "file:///a"),
  ];
  assert.equal(new Set(names).size, 4);
  assert.equal(profileName(chrome, "file:///a"), names[0]);
  assert.match(names[2], /^custom-my-browser-[0-9a-f]{10}$/);
});

test("a snap browser gets a folder it may write to", () => {
  assert.equal(profileRoot("/s", { ...chrome, executable: "/snap/bin/chromium" }, "/home/u"), "/home/u/snap/chromium/common/csharp-solution-explorer");
  assert.equal(profileRoot("/s", chrome, "/home/u"), path.join("/s", "browser-profiles"));
});

test("a profile in use is not taken twice, here or by another VS Code window", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "cse-profiles-"));
  try {
    const first = claimProfile(root, "p");
    const second = claimProfile(root, "p");
    assert.deepEqual([first.dir, second.dir], [path.join(root, "p"), path.join(root, "p-2")]);
    first.release();
    assert.equal(claimProfile(root, "p", new Set([first.dir])).dir, path.join(root, "p-3"));
    const again = claimProfile(root, "p");
    assert.equal(again.dir, first.dir);

    // After "--", or Node takes the argument for an unknown option of its own and ends.
    const script = "console.log('ready'); setInterval(() => {}, 1000)";
    const browser = spawn(process.execPath, ["-e", script, "--", `--user-data-dir=${path.join(root, "q")}`], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      await once(browser.stdout, "data");
      writeFileSync(path.join(root, "q.lock"), String(browser.pid));
      assert.equal(claimProfile(root, "q").dir, path.join(root, "q-2"));
      writeFileSync(path.join(root, "s.lock"), String(browser.pid));
      assert.equal(claimProfile(root, "s").dir, path.join(root, "s"), "the number now belongs to another program");
    } finally {
      browser.kill();
    }
    writeFileSync(path.join(root, "r.lock"), "999999999");
    assert.equal(claimProfile(root, "r").dir, path.join(root, "r"), "the browser that held it is gone");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
