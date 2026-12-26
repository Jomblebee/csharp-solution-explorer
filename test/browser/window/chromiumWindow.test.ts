import * as assert from "node:assert/strict";
import { test } from "node:test";
import type { CdpTransport } from "../../../src/browser/window/cdpHub.js";
import { ChromiumWindow } from "../../../src/browser/window/chromiumWindow.js";

const APP = "http://localhost:5000/orders";

/** A browser with one page that shows what it is told to. With `stays` it does not leave that page. */
function fakeBrowser(url: string, stays = false): { window: ChromiumWindow; done: string[] } {
  const done: string[] = [];
  let uncached = false;
  const emit = (message: object): void => transport.onMessage(JSON.stringify(message));
  const page = (method: string, shown: string): void =>
    emit({ method, params: { targetInfo: { targetId: "1", type: "page", url: shown } } });
  const transport: CdpTransport = {
    onMessage: () => {},
    onClose: () => {},
    send(text) {
      const { id, method, params } = JSON.parse(text);
      queueMicrotask(() => {
        emit({ id, result: method === "Target.attachToTarget" ? { sessionId: "own" } : {} });
        if (method === "Network.setCacheDisabled") {
          uncached = params.cacheDisabled;
        } else if (method === "Target.detachFromTarget") {
          uncached = false;
        } else if (method === "Page.reload") {
          done.push("reload");
        } else if (method === "Runtime.evaluate") {
          const [, target] = /^location\.replace\("(.*)"\)$/.exec(params.expression) ?? [];
          assert.ok(target, params.expression);
          done.push(target);
          if (!stays) {
            // The page asks for the next one a moment later; it must still be told not to use the cache.
            setTimeout(() => {
              assert.ok(uncached, "the page may come from the cache");
              page("Target.targetInfoChanged", target);
            }, 30);
          }
        }
      });
    },
  };
  const window = new ChromiumWindow(transport, () => Promise.resolve());
  page("Target.targetCreated", url);
  return { window, done };
}

test("the page is left for the empty one and shown again where the user was", async () => {
  const { window, done } = fakeBrowser(APP);
  await window.leavePage();
  assert.deepEqual(window.urls, ["about:blank"]);
  await window.returnToPage("http://localhost:5000/");
  assert.deepEqual(window.urls, [APP]);
  assert.deepEqual(done, ["about:blank", APP]);
});

test("a second restart before the page was shown again still finds it", async () => {
  const { window } = fakeBrowser(APP);
  await window.leavePage();
  await window.leavePage();
  await window.returnToPage("http://localhost:5000/");
  assert.deepEqual(window.urls, [APP]);
});

test("a window that never showed the app gets its address", async () => {
  const { window } = fakeBrowser("about:blank");
  await window.leavePage();
  await window.returnToPage("http://localhost:5000/");
  assert.deepEqual(window.urls, ["http://localhost:5000/"]);
});

test("a page that was not left is reloaded", async () => {
  const { window, done } = fakeBrowser(APP);
  await window.returnToPage("http://localhost:5000/");
  assert.deepEqual(done, ["reload"]);
});

test("a page that will not go away is reloaded after a while", async () => {
  const { window, done } = fakeBrowser(APP, true);
  await window.leavePage(60);
  await window.returnToPage("http://localhost:5000/", 60);
  assert.deepEqual(done, ["about:blank", "reload"]);
});
