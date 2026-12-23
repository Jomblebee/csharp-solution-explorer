// The command line that opens a window of its own for each browser family. Pure.

import * as path from "node:path";
import type { Browser } from "../types.js";

export interface WindowRequest {
  url: string;
  privateWindow: boolean;
  /** Our own profile folder; without one the browser uses the user's everyday profile. */
  profileDir?: string;
  platform: NodeJS.Platform;
  /** Firefox and Ladybird: where they listen for a debugger. */
  debugPort?: number;
  /** Only for tests, e.g. `--headless=new`. */
  extraArgs?: string[];
}

const PROFILE_SWITCH: Partial<Record<Browser["family"], RegExp>> = {
  chromium: /^(--?|\/)user-data-dir(=|$)/i,
  firefox: /^(--?|\/)(p|profile|profilemanager|createprofile)(=|$)/i,
  ladybird: /^--?profile/i,
};

/** Whether a custom entry's arguments choose a profile, which then is the user's and not ours to end. */
export function namesOwnProfile(browser: Browser): boolean {
  const names = PROFILE_SWITCH[browser.family];
  return names !== undefined && (browser.args ?? []).some((arg) => names.test(arg));
}

/** Chromium in a window we control over its pipe. It starts empty; the address follows once we listen. */
export function chromiumArguments(browser: Browser, request: Omit<WindowRequest, "url">): string[] {
  return withUrl(browser, "about:blank", [
    ...(request.profileDir ? [`--user-data-dir=${request.profileDir}`] : []),
    "--remote-debugging-pipe",
    "--no-first-run",
    "--no-default-browser-check",
    ...(request.privateWindow ? [chromiumPrivateSwitch(browser)] : []),
    ...(request.extraArgs ?? []),
  ]);
}

/** Every other start: the address is on the command line. */
export function windowArguments(browser: Browser, request: WindowRequest): string[] {
  const own = request.profileDir;
  const extra = request.extraArgs ?? [];
  switch (browser.family) {
    case "chromium":
      return withUrl(browser, request.url, [
        ...(own ? [`--user-data-dir=${own}`, "--no-first-run", "--no-default-browser-check"] : []),
        ...(request.privateWindow ? [chromiumPrivateSwitch(browser)] : []),
        ...extra,
      ]);
    case "firefox":
      return withUrl(
        browser,
        request.url,
        [
          ...(own ? ["-no-remote", "-profile", own] : []),
          // On Windows firefox.exe is a launcher that would end at once.
          ...(own && request.platform === "win32" ? ["-wait-for-browser"] : []),
          ...(request.debugPort ? ["--start-debugger-server", String(request.debugPort)] : []),
          ...extra,
        ],
        request.privateWindow ? ["-private-window"] : own ? [] : ["-new-window"],
      );
    case "ladybird":
      return withUrl(browser, request.url, [
        ...(own ? ["--profile-path", own] : []),
        ...(request.debugPort ? [`--devtools=${request.debugPort}`] : []),
        // `--private` only applies to a window opened by `--new-window`.
        "--new-window",
        ...(request.privateWindow ? ["--private"] : []),
        ...extra,
      ]);
    default:
      return withUrl(browser, request.url, extra);
  }
}

/** Custom arguments with `{url}` say where the address goes; otherwise it comes last. */
function withUrl(browser: Browser, url: string, before: string[], urlSwitch: string[] = []): string[] {
  const custom = browser.args ?? [];
  if (custom.some((arg) => arg.includes("{url}"))) {
    return [...before, ...custom.map((arg) => arg.replaceAll("{url}", () => url))];
  }
  return [...before, ...custom, ...urlSwitch, url];
}

export function chromiumPrivateSwitch(browser: Browser): string {
  const program = path.win32.basename(browser.executable ?? "").toLowerCase();
  const is = (name: string): boolean => browser.id === name || program.includes(name);
  if (is("edge")) {
    return "--inprivate";
  }
  return is("opera") ? "--private" : "--incognito";
}

/** `user.js` for our Firefox profile: no welcome pages, and the system's certificates (the .NET development one) count. */
export const FIREFOX_PREFERENCES = preferences([
  ["browser.aboutwelcome.enabled", false],
  ["browser.shell.checkDefaultBrowser", false],
  ["browser.startup.homepage_override.mstone", "ignore"],
  ["browser.sessionstore.resume_from_crash", false],
  ["browser.tabs.warnOnClose", false],
  ["browser.warnOnQuit", false],
  ["datareporting.policy.dataSubmissionPolicyBypassNotification", true],
  ["security.enterprise_roots.enabled", true],
  ["toolkit.startup.max_resumed_crashes", -1],
]);

/** Lets a debugger on this machine connect without a question, for the runs that debug C# in the page. */
export const FIREFOX_DEBUG_PREFERENCES = preferences([
  ["devtools.debugger.remote-enabled", true],
  ["devtools.debugger.prompt-connection", false],
  ["devtools.chrome.enabled", true],
]);

function preferences(entries: [name: string, value: string | number | boolean][]): string {
  return entries.map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`).join("");
}
