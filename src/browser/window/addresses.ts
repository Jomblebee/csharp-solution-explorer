// Which address to wait for and which to open, from a launch profile's `applicationUrl` and `launchUrl`. Pure.

/** One address the program is expected to answer on. */
export interface AppAddress {
  /** As a browser on this machine opens it, without a trailing slash. */
  url: string;
  host: string;
  port: number;
}

const ANY_HOST = /^(\*|\+|0\.0\.0\.0|\[::\]|\[::0\])$/;

/** Parses `https://localhost:7001;http://*:5000`; entries that cannot be opened are left out. */
export function parseAddresses(urls: string | undefined): AppAddress[] {
  const found: AppAddress[] = [];
  for (const entry of (urls ?? "").split(";")) {
    // Not `new URL`: Kestrel's `*` and `+` are no valid hosts.
    const match = /^(https?):\/\/(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?/i.exec(entry.trim());
    if (!match) {
      continue;
    }
    const scheme = match[1].toLowerCase();
    const host = ANY_HOST.test(match[2]) ? "localhost" : match[2];
    const port = match[3] ? Number(match[3]) : scheme === "https" ? 443 : 80;
    // Port 0: the system picks one, which only the program's output tells.
    if (port === 0 || port > 65535) {
      continue;
    }
    const url = `${scheme}://${host}${match[3] ? `:${port}` : ""}`;
    if (!found.some((address) => address.url === url)) {
      found.push({ url, host: host.replace(/^\[|\]$/g, ""), port });
    }
  }
  return found;
}

/** The address a program announces in its output, e.g. "Now listening on: http://[::]:5000". */
export function announcedAddress(output: string): AppAddress | undefined {
  const match = /\bNow listening on:\s+(https?:\/\/\S+)/.exec(output);
  return match ? parseAddresses(match[1])[0] : undefined;
}

/** What the browser opens: `launchUrl` may be a path of the app, or a whole address of its own. */
export function browserUrl(base: string, launchUrl: string | undefined): string {
  if (!launchUrl) {
    return base;
  }
  return isAbsoluteUrl(launchUrl) ? launchUrl : `${base}/${launchUrl.replace(/^\/+/, "")}`;
}

export function isAbsoluteUrl(url: string | undefined): boolean {
  return /^https?:\/\//i.test(url ?? "");
}
