// Opens the chosen browser: in a window of our own where the browser allows it.

import { spawn, type StdioOptions } from "node:child_process";
import { writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { errorText } from "../../shared/errorText.js";
import { freePort } from "../firefoxDebugging/firefoxSession.js";
import { getSelectedBrowser, isPrivateWindow, useOwnWindow } from "../browserSettings.js";
import { isRemoteWindow } from "../../shared/remoteWindow.js";
import { SAFARI_ID } from "../catalog.js";
import type { Browser } from "../types.js";
import { chromiumArguments, namesOwnProfile, FIREFOX_DEBUG_PREFERENCES, FIREFOX_PREFERENCES, windowArguments } from "./browserArguments.js";
import { BrowserProcess, PipeTransport } from "./browserProcess.js";
import { WindowLostError, type BrowserWindow } from "./browserWindow.js";
import { ChromiumWindow } from "./chromiumWindow.js";
import { ProcessWindow } from "./processWindow.js";
import { claimProfile, profileName, profileRoot, type ClaimedProfile } from "./profiles.js";
import { openRemoteWindow } from "./remoteWindow.js";
import { SafariWindow } from "./safariWindow.js";

/** Lets the integration tests run a browser without a window, e.g. `--headless=new --use-mock-keychain`. */
const extraArgs = (): string[] => (process.env.CSE_BROWSER_ARGS ?? "").split(" ").filter(Boolean);

/** Makes the integration tests take the way of a remote window in a local one. */
const usesCompanion = (): boolean => isRemoteWindow() || process.env.CSE_BROWSER_COMPANION === "1";

export interface OpenedBrowser {
  browser: Browser;
  /** Absent when the address was only handed over: nothing more is known about the window. */
  window?: BrowserWindow;
  /** The chosen browser cannot be started from a remote window; the default browser was used. */
  replacedByDefault?: boolean;
  /** Why Safari could not be scripted, usually because the user did not allow it; it only got the address. */
  notScriptable?: string;
}

/**
 * A browser that may show the user's everyday tabs, because it gets no profile of ours. It is only
 * started, never ended.
 */
function onlyTakesAddresses(browser: Browser): boolean {
  return browser.family === "external" || browser.family === "other" || namesOwnProfile(browser);
}

/**
 * Opens `url`. With `prepare`, a Chromium window first shows an empty page while `prepare` runs, so
 * that a debugger is there before the first line of the app. `prepareFirefox` does that for Firefox and
 * Ladybird, and loads the page itself; when it cannot, it says so and the page is opened without it.
 */
export async function openBrowser(
  url: string,
  storage: vscode.Uri,
  options: {
    needsOwnWindow?: boolean;
    prepare?: (window: ChromiumWindow) => Promise<void>;
    prepareFirefox?: (window: ProcessWindow) => Promise<boolean>;
  } = {},
): Promise<OpenedBrowser> {
  const browser = await getSelectedBrowser();
  if (browser.family === "none") {
    return { browser };
  }
  if (usesCompanion()) {
    if (browser.family === "chromium") {
      const remote = await openRemoteChromium(browser, url, options.prepare);
      if (remote) {
        return remote;
      }
    }
    await vscode.env.openExternal(vscode.Uri.parse(url, true));
    return { browser, replacedByDefault: browser.family !== "chromium" && browser.family !== "external" };
  }
  let notScriptable: string | undefined;
  if (browser.id === SAFARI_ID && useOwnWindow()) {
    try {
      const window = await SafariWindow.open(url);
      return window === "tab" ? { browser } : { browser, window };
    } catch (err) {
      notScriptable = errorText(err);
    }
  }
  if (onlyTakesAddresses(browser)) {
    if (browser.executable) {
      runDetached(browser.executable, windowArguments(browser, { url, privateWindow: isPrivateWindow(), platform: process.platform }));
    } else {
      await vscode.env.openExternal(vscode.Uri.parse(url, true));
    }
    return { browser, notScriptable };
  }
  if (!browser.executable) {
    throw new Error(`No program is known for ${browser.name}.`);
  }
  const request = { url, privateWindow: isPrivateWindow(), platform: process.platform, extraArgs: extraArgs() };
  // Chromium cannot be debugged in the everyday profile, by its own rule; the others may be running already.
  if (!useOwnWindow() && !options.needsOwnWindow) {
    runDetached(browser.executable, windowArguments(browser, request));
    return { browser };
  }
  if (browser.family === "chromium") {
    const window = await openChromium(browser, browser.executable, storage);
    await show(window, url, options.prepare);
    return { browser, window };
  }
  const { executable } = browser;
  const start = (address: string, debugPort?: number): ProcessWindow => {
    const profile = claim(browser, storage);
    if (browser.family === "firefox") {
      writeFileSync(path.join(profile.dir, "user.js"), FIREFOX_PREFERENCES + (debugPort ? FIREFOX_DEBUG_PREFERENCES : ""));
    }
    const started = startIn(profile, executable, windowArguments(browser, { ...request, url: address, profileDir: profile.dir, debugPort }));
    const ladybird = browser.family === "ladybird";
    return new ProcessWindow(started, ladybird ? "ladybird-render" : undefined, debugPort ? { port: debugPort, ladybird } : undefined);
  };
  if (options.prepareFirefox) {
    const window = start("about:blank", await freePort());
    if (await options.prepareFirefox(window)) {
      return { browser, window };
    }
    await window.close();
  }
  return { browser, window: start(url) };
}

/** Undefined, after a message, when the browser on the user's computer cannot be controlled from here. */
async function openRemoteChromium(
  browser: Browser,
  url: string,
  prepare?: (window: ChromiumWindow) => Promise<void>,
): Promise<OpenedBrowser | undefined> {
  try {
    const window = await openRemoteWindow(browser, { privateWindow: isPrivateWindow(), extraArgs: extraArgs() });
    const local = await vscode.env.asExternalUri(vscode.Uri.parse(url, true));
    await show(window, local.toString(true), prepare);
    return { browser, window };
  } catch (err) {
    void vscode.window.showWarningMessage(
      `${browser.name} on your computer could not be controlled from this remote window (${errorText(err)}). ` +
        "The page was opened in your default browser; closing it does not end the program.",
    );
    return undefined;
  }
}

async function show(window: ChromiumWindow, url: string, prepare?: (window: ChromiumWindow) => Promise<void>): Promise<void> {
  try {
    await prepare?.(window);
    await window.open(url);
  } catch (err) {
    await window.close();
    throw err;
  }
}

async function openChromium(browser: Browser, executable: string, storage: vscode.Uri): Promise<ChromiumWindow> {
  const tried = new Set<string>();
  for (;;) {
    const profile = claim(browser, storage, tried);
    const args = chromiumArguments(browser, {
      profileDir: profile.dir,
      privateWindow: isPrivateWindow(),
      platform: process.platform,
      extraArgs: extraArgs(),
    });
    const started = startIn(profile, executable, args, ["ignore", "ignore", "ignore", "pipe", "pipe"]);
    const window = new ChromiumWindow(new PipeTransport(started.child), (ask) => started.end(ask));
    try {
      await window.ready();
      return window;
    } catch (err) {
      await window.close();
      const failure = await Promise.race([started.exited, Promise.resolve(undefined)]);
      // A second try with the next profile: a browser we do not know of may hold the first one, and
      // then the new process only hands over to it and ends.
      tried.add(profile.dir);
      if (failure || tried.size > 1 || !(err instanceof WindowLostError)) {
        throw failure ?? err;
      }
    }
  }
}

function claim(browser: Browser, storage: vscode.Uri, skip?: Set<string>): ClaimedProfile {
  const workspace = vscode.workspace.workspaceFile ?? vscode.workspace.workspaceFolders?.[0]?.uri;
  return claimProfile(
    profileRoot(storage.fsPath, browser, os.homedir()),
    profileName(browser, workspace?.toString() ?? ""),
    skip,
  );
}

function startIn(profile: ClaimedProfile, executable: string, args: string[], stdio?: StdioOptions): BrowserProcess {
  const started = BrowserProcess.start(executable, args, stdio);
  profile.usedBy(started.child.pid);
  void started.exited.then(() => profile.release());
  return started;
}

function runDetached(executable: string, args: string[]): void {
  const child = spawn(executable, args, { stdio: "ignore", detached: true });
  child.on("error", (err) => {
    void vscode.window.showErrorMessage(`The browser could not be started: ${err.message}`);
  });
  child.unref();
}
