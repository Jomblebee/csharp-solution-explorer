import type { BrowserWindow } from "./browserWindow.js";
import { wait, WindowLostError } from "./browserWindow.js";
import { CdpHub, type CdpTransport } from "./cdpHub.js";
import { OpenPages } from "./openPages.js";
import { RelayServer } from "./relayServer.js";

/** A sign-in popup or a page moving to another site may leave no page for a moment. */
const CLOSED_AFTER_MS = 1_000;
const EMPTY_PAGE = "about:blank";
/** Leaving a page may take the user's answer to "Leave site?"; the restart does not wait for it for good. */
const LEAVE_TIMEOUT_MS = 5_000;

export interface DebugEndpoint {
  port: number;
  /** The browser's WebSocket; secret, see relayServer.ts. */
  url: string;
}

/** A window of a Chromium browser driven over the DevTools protocol, wherever the browser runs. */
export class ChromiumWindow implements BrowserWindow {
  readonly closedByUser: Promise<void>;
  private readonly hub: CdpHub;
  private readonly pages = new OpenPages();
  private readonly lost: Promise<void>;
  private connectionLost!: () => void;
  private userClosed!: () => void;
  private closing = false;
  private closeTimer: NodeJS.Timeout | undefined;
  private relay: RelayServer | undefined;
  /** The page `leavePage` left. Kept until it is shown again, over a second restart too. */
  private leftUrl: string | undefined;

  constructor(
    transport: CdpTransport,
    /** Ends the browser; `ask` requests it politely. */
    private readonly end: (ask: () => void) => Promise<void>,
  ) {
    this.closedByUser = new Promise((resolve) => (this.userClosed = resolve));
    this.lost = new Promise((resolve) => (this.connectionLost = resolve));
    this.hub = new CdpHub(
      transport,
      (method, params) => {
        this.pages.handle(method, params);
        this.checkClosed();
      },
      () => {
        this.connectionLost();
        clearTimeout(this.closeTimer);
        this.relay?.dispose();
        if (!this.closing && this.pages.ids.length + Number(this.pages.allClosed) > 0) {
          this.closing = true;
          this.userClosed();
        }
      },
    );
  }

  /** Waits for the first, still empty page. */
  async ready(timeoutMs = 30_000): Promise<void> {
    void this.hub.command("Target.setDiscoverTargets", { discover: true }).catch(() => undefined);
    const deadline = Date.now() + timeoutMs;
    while (this.pages.ids.length === 0) {
      const gone = await Promise.race([this.lost.then(() => true), wait(50).then(() => false)]);
      if (gone || Date.now() > deadline) {
        throw new WindowLostError("The browser did not open a window.");
      }
    }
  }

  async open(url: string): Promise<void> {
    await this.inFirstPage("Page.navigate", { url });
  }

  async reload(): Promise<void> {
    await this.inFirstPage("Page.reload");
  }

  /**
   * Shows an empty page until `returnToPage`. The .NET debug proxy ends when a page with a running
   * program is replaced while it is connecting, and the breakpoints are gone without a word.
   */
  async leavePage(timeoutMs = LEAVE_TIMEOUT_MS): Promise<void> {
    const [url] = this.pages.urls;
    if (url === undefined || url === EMPTY_PAGE) {
      return;
    }
    this.leftUrl = url;
    await this.replacePage(url, EMPTY_PAGE, timeoutMs);
  }

  /** Loads the page again: the one `leavePage` left, or `fallback` when the window has shown none yet. */
  async returnToPage(fallback: string, timeoutMs = LEAVE_TIMEOUT_MS): Promise<void> {
    const url = this.leftUrl ?? fallback;
    this.leftUrl = undefined;
    if (this.pages.urls[0] === EMPTY_PAGE) {
      await this.replacePage(EMPTY_PAGE, url, timeoutMs);
    } else {
      await this.reload();
    }
  }

  /** Where a debugger attaches. Stays the same for this window: the .NET proxy remembers the first one. */
  async debugEndpoint(): Promise<DebugEndpoint> {
    if (!this.relay) {
      this.relay = await RelayServer.start();
      this.relay.serve(this.hub);
    }
    return { port: this.relay.port, url: this.relay.debuggerUrl };
  }

  async close(): Promise<void> {
    this.closing = true;
    clearTimeout(this.closeTimer);
    await this.end(() => void this.hub.command("Browser.close").catch(() => undefined));
    this.relay?.dispose();
  }

  /** Closes the tabs as a user would; for the integration tests. */
  async closePages(): Promise<void> {
    await Promise.all(this.pages.ids.map((targetId) => this.hub.command("Target.closeTarget", { targetId })));
  }

  get urls(): string[] {
    return this.pages.urls;
  }

  /**
   * Unlike `Page.navigate` this adds nothing to what the Back button goes through. The page is asked
   * for anew, as a reload does; that ends with our connection, so it stays until the page has changed.
   */
  private async replacePage(from: string, to: string, timeoutMs: number): Promise<void> {
    const [page] = this.pages.ids;
    if (page === undefined) {
      return;
    }
    await this.hub.inPage(page, async (command) => {
      await command("Network.enable");
      await command("Network.setCacheDisabled", { cacheDisabled: true });
      await command("Runtime.evaluate", { expression: `location.replace(${JSON.stringify(to)})` });
      const deadline = Date.now() + timeoutMs;
      while (this.pages.urls[0] === from && Date.now() < deadline) {
        await wait(20);
      }
    });
  }

  private async inFirstPage(method: string, params: object = {}): Promise<void> {
    const [page] = this.pages.ids;
    if (page === undefined) {
      return;
    }
    await this.hub.inPage(page, async (command) => {
      await command(method, params);
    });
  }

  private checkClosed(): void {
    clearTimeout(this.closeTimer);
    if (this.closing || !this.pages.allClosed) {
      return;
    }
    this.closeTimer = setTimeout(() => {
      this.userClosed();
      // On macOS the browser would stay in the Dock without a window.
      void this.close();
    }, CLOSED_AFTER_MS);
  }
}
