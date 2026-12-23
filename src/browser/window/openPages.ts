// Tells from the browser's target events whether a window is still open. Pure.

interface TargetInfo {
  targetId: string;
  type: string;
  subtype?: string;
  url: string;
}

/** Pages the browser itself keeps, which no user sees as a tab. */
const INTERNAL = /^(devtools|chrome-extension|chrome-untrusted):|^[a-z]+:\/\/[^/]+\.top-chrome\//;

export class OpenPages {
  private readonly pages = new Map<string, string>();
  private seen = false;

  /** Feed `Target.targetCreated`, `targetInfoChanged` and `targetDestroyed`. */
  handle(method: string, params: unknown): void {
    if (method === "Target.targetDestroyed") {
      this.pages.delete((params as { targetId: string }).targetId);
      return;
    }
    if (method !== "Target.targetCreated" && method !== "Target.targetInfoChanged") {
      return;
    }
    const { targetId, type, subtype, url } = (params as { targetInfo: TargetInfo }).targetInfo;
    if (type === "page" && subtype === undefined && !INTERNAL.test(url)) {
      this.pages.set(targetId, url);
      this.seen = true;
    } else {
      this.pages.delete(targetId);
    }
  }

  /** The open pages, oldest first. */
  get ids(): string[] {
    return [...this.pages.keys()];
  }

  get urls(): string[] {
    return [...this.pages.values()];
  }

  /** True once there was a page and none is left. */
  get allClosed(): boolean {
    return this.seen && this.pages.size === 0;
  }
}
