import * as assert from "node:assert/strict";
import { test } from "node:test";
import { BrowserProcess } from "../../../src/browser/window/browserProcess.js";
import { ProcessWindow } from "../../../src/browser/window/processWindow.js";

// A Node.js process stands in for the browser.
const start = (script: string): BrowserProcess => BrowserProcess.start(process.execPath, ["-e", script]);
const RUN = "setInterval(() => {}, 1000)";

const settledWithin = (promise: Promise<unknown>, ms: number): Promise<boolean> =>
  Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);

test("closing the window ends its process and does not count as closed by the user", async () => {
  const browser = start(RUN);
  const window = new ProcessWindow(browser);
  await window.close();
  assert.ok(await settledWithin(browser.exited, 100));
  assert.equal(await settledWithin(window.closedByUser, 200), false);
});

test("a browser that ends by itself was closed by the user", async () => {
  const window = new ProcessWindow(start("setTimeout(() => {}, 3300)"));
  assert.ok(await settledWithin(window.closedByUser, 10_000));
});

test("a process that ends at once has only handed the address over", async () => {
  const browser = start("");
  const window = new ProcessWindow(browser);
  await browser.exited;
  assert.equal(await settledWithin(window.closedByUser, 300), false);
  await window.close();
});

test("a program that does not exist is an error, not a closed window", async () => {
  const browser = BrowserProcess.start("/no/such/browser", []);
  const window = new ProcessWindow(browser);
  assert.ok((await browser.exited) instanceof Error);
  assert.equal(await settledWithin(window.closedByUser, 300), false);
});
