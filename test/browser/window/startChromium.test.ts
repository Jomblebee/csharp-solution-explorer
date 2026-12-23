import * as assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { BrowserProcess } from "../../../src/browser/window/browserProcess.js";
import { WindowLostError } from "../../../src/browser/window/browserWindow.js";
import type { ChromiumWindow } from "../../../src/browser/window/chromiumWindow.js";
import { startChromium } from "../../../src/browser/window/startChromium.js";

/** Ends at once for the first `failing` starts, then reports a page and stays until it is asked to close. */
const FAKE_BROWSER = `
const fs = require("node:fs");
const [log, failing, profile] = process.argv.slice(2);
fs.appendFileSync(log, profile + "\\n");
if (fs.readFileSync(log, "utf8").trim().split("\\n").length <= Number(failing)) process.exit(21);
const send = (message) => fs.writeSync(4, JSON.stringify(message) + "\\0");
send({ method: "Target.targetCreated", params: { targetInfo: { targetId: "1", type: "page", url: "about:blank" } } });
fs.createReadStream(null, { fd: 3 }).on("data", (text) => String(text).includes("Browser.close") && process.exit(0));
`;

interface Result {
  window?: ChromiumWindow;
  error?: unknown;
  profiles: string[];
  lines: string[];
}

async function open(t: TestContext, failing: number, executable = process.execPath): Promise<Result> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "start-chromium-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const [script, log] = [path.join(dir, "browser.cjs"), path.join(dir, "starts.txt")];
  writeFileSync(script, FAKE_BROWSER);
  writeFileSync(log, "");
  const lines: string[] = [];
  const result = await startChromium({
    claim: (skip) => ({ dir: `profile-${skip.size + 1}`, usedBy: () => {}, release: () => {} }),
    start: (profile, stdio) => BrowserProcess.start(executable, [script, log, String(failing), profile.dir], stdio),
    log: (line) => lines.push(line),
    pauseMs: 10,
  }).then(
    (window) => ({ window }),
    (error: unknown) => ({ error }),
  );
  await (result as Result).window?.close();
  return { ...result, profiles: readFileSync(log, "utf8").trim().split("\n"), lines };
}

test("a browser that opens its window is started once", async (t) => {
  const { window, profiles, lines } = await open(t, 0);
  assert.ok(window);
  assert.deepEqual(profiles, ["profile-1"]);
  assert.deepEqual(lines, []);
});

test("a browser that ends at once gets two more tries, the last with the first profile", async (t) => {
  const { window, profiles, lines } = await open(t, 2);
  assert.ok(window);
  assert.deepEqual(profiles, ["profile-1", "profile-2", "profile-1"]);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /ended \d+ ms after its start, before it had a window \(code 21, signal none\)/);
});

test("a browser that always ends at once is given up after the third try", async (t) => {
  const { error, profiles, lines } = await open(t, 99);
  assert.ok(error instanceof WindowLostError);
  assert.equal(profiles.length, 3);
  assert.equal(lines.length, 3);
});

test("a program that does not exist is not tried again", async (t) => {
  const { error, lines } = await open(t, 0, path.join(os.tmpdir(), "no-such-browser"));
  assert.equal((error as NodeJS.ErrnoException).code, "ENOENT");
  assert.equal(lines.length, 1);
});
