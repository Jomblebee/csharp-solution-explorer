import * as net from "node:net";
import { RdpConnection } from "./rdpConnection.js";

const EMPTY_PAGE = "about:blank";
const TIMEOUT_MS = 20_000;
const ATTEMPT_MS = 1_000;

/**
 * Waits for the browser and brings its tab to the empty page. The .NET debug proxy gets confused when
 * a page with a running program is replaced while it is connecting, which is what a restart does.
 */
export async function showEmptyPage(port: number): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    const connection = new RdpConnection(net.connect(port, "127.0.0.1"), () => {}, () => {});
    const timer = setTimeout(() => connection.close(), ATTEMPT_MS);
    try {
      const tab = selectedTab((await connection.ask("root", "listTabs", "tabs")).tabs);
      if (tab?.url === EMPTY_PAGE) {
        return;
      }
      if (tab) {
        await connection.tell(tab.actor, "navigateTo", { url: EMPTY_PAGE, waitForLoad: false });
      }
    } catch (err) {
      if (Date.now() > deadline) {
        throw err;
      }
    } finally {
      clearTimeout(timer);
      connection.close();
    }
    if (Date.now() > deadline) {
      throw new Error("The browser did not get ready for debugging.");
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export interface Tab {
  actor: string;
  url?: string;
  selected?: boolean;
}

export function selectedTab(tabs: unknown): Tab | undefined {
  const all = (tabs ?? []) as Tab[];
  return all.find((tab) => tab.selected) ?? all[0];
}
