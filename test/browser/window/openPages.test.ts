import * as assert from "node:assert/strict";
import { test } from "node:test";
import { WindowList } from "../../../src/browser/window/macWindowWatch.js";
import { OpenPages } from "../../../src/browser/window/openPages.js";

const info = (targetId: string, url = "http://localhost/", type = "page", subtype?: string) => ({ targetInfo: { targetId, type, subtype, url } });

test("closed means that the last page is gone, not that there never was one", () => {
  const pages = new OpenPages();
  assert.equal(pages.allClosed, false);
  pages.handle("Target.targetCreated", info("a"));
  pages.handle("Target.targetCreated", info("b"));
  pages.handle("Target.targetDestroyed", { targetId: "a" });
  assert.equal(pages.allClosed, false);
  assert.deepEqual(pages.ids, ["b"]);
  pages.handle("Target.targetDestroyed", { targetId: "b" });
  assert.equal(pages.allClosed, true);
});

test("what the browser keeps for itself is no page", () => {
  const pages = new OpenPages();
  pages.handle("Target.targetCreated", info("w", "http://localhost/w.js", "service_worker"));
  pages.handle("Target.targetCreated", info("d", "devtools://devtools/bundled/inspector.html"));
  pages.handle("Target.targetCreated", info("o", "chrome://omnibox-popup.top-chrome/"));
  pages.handle("Target.targetCreated", info("p", "http://localhost/next", "page", "prerender"));
  assert.deepEqual(pages.ids, []);
  assert.equal(pages.allClosed, false);
});

test("a page that crashes or moves on stays open", () => {
  const pages = new OpenPages();
  pages.handle("Target.targetCreated", info("a", "about:blank"));
  pages.handle("Target.targetInfoChanged", info("a", "https://login.test/"));
  pages.handle("Target.targetCrashed", { targetId: "a", status: "crashed" });
  assert.deepEqual(pages.urls, ["https://login.test/"]);
});

test("macOS windows count as closed after two lists without them, and only once there was a window", () => {
  const windows = new WindowList();
  assert.equal(windows.push("\n\n\n7!\n\n"), false);
  assert.equal(windows.push("7!\n"), false);
  assert.equal(windows.push("\n"), false);
  assert.equal(windows.push("\n"), true);
});

test("a minimised macOS window is open, one that never was on the screen is none", () => {
  const windows = new WindowList();
  assert.equal(windows.push("9\n9\n9\n"), false);
  assert.equal(windows.push("7! 9\n7 9\n7 9\n7 9\n"), false);
  assert.equal(windows.push("9\n9"), false);
  assert.equal(windows.push("\n"), true);
});
