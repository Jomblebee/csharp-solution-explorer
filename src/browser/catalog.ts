// Which browsers there are on this machine. Pure — no vscode, the file system is passed in.

import * as path from "node:path";
import type { Browser, BrowserFamily } from "./types.js";
import { namesOwnProfile } from "./window/browserArguments.js";

export interface BrowserEnv {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  homeDir: string;
  isFile(file: string): boolean;
  isDirectory(directory: string): boolean;
  listDirectory(directory: string): string[];
  readText(file: string): string | undefined;
}

/** One entry of `csharpSolutionExplorer.browser.custom`. */
export interface CustomBrowserEntry {
  name: string;
  path: string;
  args?: string[];
  family?: string;
}

export const DEFAULT_BROWSER: Browser = { id: "default", name: "Default browser", family: "external" };

/** F5 only starts the program. */
export const NO_BROWSER: Browser = { id: "none", name: "No browser", family: "none" };

export const SAFARI_ID = "safari";

interface KnownBrowser {
  id: string;
  name: string;
  family: BrowserFamily;
  /** Relative to the Windows installation folders. */
  windows: string[];
  /** Relative to an Applications folder; the program inside the bundle. */
  mac: string;
  /** Looked up on PATH. */
  linuxNames: string[];
  linuxPaths: string[];
}

const KNOWN: KnownBrowser[] = [
  {
    id: "chrome",
    name: "Google Chrome",
    family: "chromium",
    windows: ["Google\\Chrome\\Application\\chrome.exe"],
    mac: "Google Chrome.app/Contents/MacOS/Google Chrome",
    linuxNames: ["google-chrome", "google-chrome-stable"],
    linuxPaths: ["/opt/google/chrome/chrome", "/usr/bin/google-chrome"],
  },
  {
    id: "edge",
    name: "Microsoft Edge",
    family: "chromium",
    windows: ["Microsoft\\Edge\\Application\\msedge.exe"],
    mac: "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    linuxNames: ["microsoft-edge", "microsoft-edge-stable"],
    linuxPaths: ["/opt/microsoft/msedge/msedge"],
  },
  {
    id: "firefox",
    name: "Firefox",
    family: "firefox",
    windows: ["Mozilla Firefox\\firefox.exe"],
    mac: "Firefox.app/Contents/MacOS/firefox",
    linuxNames: ["firefox", "firefox-esr"],
    linuxPaths: ["/usr/lib/firefox/firefox", "/snap/bin/firefox"],
  },
  {
    id: "brave",
    name: "Brave",
    family: "chromium",
    windows: ["BraveSoftware\\Brave-Browser\\Application\\brave.exe"],
    mac: "Brave Browser.app/Contents/MacOS/Brave Browser",
    linuxNames: ["brave-browser", "brave"],
    linuxPaths: ["/opt/brave.com/brave/brave-browser", "/snap/bin/brave"],
  },
  {
    id: "vivaldi",
    name: "Vivaldi",
    family: "chromium",
    windows: ["Vivaldi\\Application\\vivaldi.exe"],
    mac: "Vivaldi.app/Contents/MacOS/Vivaldi",
    linuxNames: ["vivaldi", "vivaldi-stable"],
    linuxPaths: ["/opt/vivaldi/vivaldi"],
  },
  {
    id: "opera",
    name: "Opera",
    family: "chromium",
    // launcher.exe of older versions hands over to another process, so opera.exe comes first.
    windows: ["Programs\\Opera\\opera.exe", "Opera\\opera.exe", "Programs\\Opera\\launcher.exe", "Opera\\launcher.exe"],
    mac: "Opera.app/Contents/MacOS/Opera",
    linuxNames: ["opera"],
    linuxPaths: ["/snap/bin/opera"],
  },
  {
    id: "chromium",
    name: "Chromium",
    family: "chromium",
    windows: ["Chromium\\Application\\chrome.exe"],
    mac: "Chromium.app/Contents/MacOS/Chromium",
    linuxNames: ["chromium", "chromium-browser"],
    linuxPaths: ["/snap/bin/chromium"],
  },
  {
    id: "ladybird",
    name: "Ladybird",
    family: "ladybird",
    windows: [],
    mac: "Ladybird.app/Contents/MacOS/Ladybird",
    linuxNames: ["Ladybird", "ladybird"],
    linuxPaths: ["/usr/local/bin/Ladybird"],
  },
];

const AUTOMATIC_ORDER = ["chrome", "edge", "brave", "vivaldi", "opera", "chromium"];

/** The default browser, the installed known ones and the custom entries whose program exists. */
export function findBrowsers(env: BrowserEnv, custom: CustomBrowserEntry[] = []): Browser[] {
  const browsers: Browser[] = [DEFAULT_BROWSER];
  for (const known of KNOWN) {
    const executable = candidates(known, env).find((file) => env.isFile(file));
    if (executable) {
      browsers.push({ id: known.id, name: known.name, family: known.family, executable });
    }
  }
  if (env.platform === "darwin" && env.isDirectory("/Applications/Safari.app")) {
    browsers.push({
      id: SAFARI_ID,
      name: "Safari",
      family: "other",
      executable: "/usr/bin/open",
      args: ["-a", "Safari", "{url}"],
    });
  }
  for (const entry of custom) {
    const browser = customBrowser(entry, env);
    if (browser) {
      browsers.push(browser);
    }
  }
  return browsers;
}

/**
 * For a remote window: the browser runs on the user's machine, where nothing can be searched.
 * Chrome and Edge have no program path, and custom paths are taken as written.
 */
export function remoteBrowsers(custom: CustomBrowserEntry[] = []): Browser[] {
  const fixed = KNOWN.filter((known) => known.id === "chrome" || known.id === "edge").map(
    ({ id, name, family }): Browser => ({ id, name, family }),
  );
  return [DEFAULT_BROWSER, ...fixed, ...custom.map((entry) => toCustom(entry, entry.path))];
}

/** The browser to use when none is chosen. */
export function preferredBrowser(browsers: Browser[]): Browser {
  for (const id of AUTOMATIC_ORDER) {
    const found = browsers.find((browser) => browser.id === id);
    if (found) {
      return found;
    }
  }
  return DEFAULT_BROWSER;
}

/** Undefined when the entry's program does not exist. */
export function customBrowser(entry: CustomBrowserEntry, env: BrowserEnv): Browser | undefined {
  const executable = resolveProgram(entry.path, env);
  return executable ? toCustom(entry, executable) : undefined;
}

export function guessFamily(program: string): BrowserFamily {
  const name = (program.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? "")
    .toLowerCase()
    .replace(/\.(exe|app|appimage)$/, "");
  const has = (words: string): boolean => new RegExp(`(^|[^a-z])(${words})($|[^a-z])`).test(name);
  if (has("ladybird")) {
    return "ladybird";
  }
  if (has("firefox|librewolf|waterfox|floorp|iceweasel|zen")) {
    return "firefox";
  }
  return has("chrome|msedge|edge|brave|vivaldi|opera|chromium|thorium") ? "chromium" : "other";
}

/** Splits typed arguments at spaces; single or double quotes keep a part together. */
export function splitArguments(text: string): string[] {
  const parts = text.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
  return parts.map((part) => part.replace(/"([^"]*)"|'([^']*)'/g, (_, double: string, single: string) => double ?? single));
}

export interface CapabilityContext {
  remote: boolean;
  ownWindow: boolean;
  closeEndsDebugging: boolean;
}

/** What F5 can do with a browser, in one line. */
export function capabilityLine(browser: Browser, context: CapabilityContext): string {
  if (browser.family === "none") {
    return "F5 only starts the program";
  }
  if (browser.family === "external") {
    return "opens a tab; not closed with the program, closing it is not noticed, no private window";
  }
  if (browser.id === SAFARI_ID) {
    if (!context.ownWindow) {
      return "opens a tab only; not closed with the program, closing it is not noticed, no private window";
    }
    const window = context.closeEndsDebugging ? "closes with the program" : "closing it keeps the program running";
    return `new window with your everyday logins, ${window} (macOS asks once), no C# breakpoints in WebAssembly`;
  }
  if (context.remote && (browser.family !== "chromium" || namesOwnProfile(browser))) {
    return "cannot be started from a remote window; your default browser opens instead";
  }
  if (browser.family === "other") {
    return "started with the address; not closed with the program, closing it is not noticed";
  }
  if (namesOwnProfile(browser)) {
    return "the profile named in its arguments; not closed with the program, closing it is not noticed";
  }
  if (!context.ownWindow && !context.remote) {
    const everyday = "your everyday profile; not closed with the program, closing it is not noticed";
    return `${everyday}; own window for debugging WebAssembly`;
  }
  const window = context.closeEndsDebugging
    ? "own window, closes with the program"
    : "own window, closing it keeps the program running";
  return `${context.remote ? "on your computer, " : ""}${window}, C# breakpoints in WebAssembly`;
}

function toCustom(entry: CustomBrowserEntry, executable: string): Browser {
  const families: BrowserFamily[] = ["chromium", "firefox", "ladybird", "other"];
  return {
    id: `custom:${entry.name}`,
    name: entry.name,
    family: families.find((family) => family === entry.family) ?? guessFamily(executable),
    executable,
    args: Array.isArray(entry.args) ? entry.args.filter((arg) => typeof arg === "string") : undefined,
  };
}

function pathFor(env: BrowserEnv): path.PlatformPath {
  return env.platform === "win32" ? path.win32 : path.posix;
}

function candidates(known: KnownBrowser, env: BrowserEnv): string[] {
  const { join } = pathFor(env);
  if (env.platform === "win32") {
    const bases = ["LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"]
      .map((name) => env.env[name])
      .filter((base): base is string => !!base);
    return known.windows.flatMap((relative) => bases.map((base) => join(base, relative)));
  }
  if (env.platform === "darwin") {
    return ["/Applications", join(env.homeDir, "Applications")].map((base) => join(base, known.mac));
  }
  // On Ubuntu /usr/bin/firefox only starts the snap, which cannot use a profile outside its own folder.
  const snaps = known.linuxPaths.filter((file) => file.startsWith("/snap/"));
  return [...snaps, ...known.linuxNames.flatMap((name) => onPath(name, env)), ...known.linuxPaths];
}

function onPath(name: string, env: BrowserEnv): string[] {
  const { join, delimiter } = pathFor(env);
  return (env.env.PATH ?? "")
    .split(delimiter)
    .filter((directory) => directory !== "")
    .map((directory) => join(directory, name));
}

/** A typed path, `~/…`, a bare name on PATH or, on macOS, an application bundle. */
function resolveProgram(typed: string, env: BrowserEnv): string | undefined {
  const paths = pathFor(env);
  const file = /^~[/\\]/.test(typed) ? paths.join(env.homeDir, typed.slice(2)) : typed;
  if (env.platform === "darwin" && /\.app\/*$/i.test(file)) {
    return bundleProgram(file.replace(/\/+$/, ""), env);
  }
  if (env.isFile(file)) {
    return file;
  }
  return /[/\\]/.test(file) ? undefined : onPath(file, env).find((candidate) => env.isFile(candidate));
}

function bundleProgram(bundle: string, env: BrowserEnv): string | undefined {
  const { join, basename } = path.posix;
  const directory = join(bundle, "Contents", "MacOS");
  const plist = env.readText(join(bundle, "Contents", "Info.plist"));
  const declared = plist && /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
  // A binary Info.plist cannot be read this way; then the usual name or the only program is taken.
  const names = [declared, basename(bundle).replace(/\.app$/i, "")].filter((name): name is string => !!name);
  const programs = env.listDirectory(directory);
  const name = names.find((candidate) => env.isFile(join(directory, candidate))) ?? (programs.length === 1 ? programs[0] : undefined);
  return name && env.isFile(join(directory, name)) ? join(directory, name) : undefined;
}
