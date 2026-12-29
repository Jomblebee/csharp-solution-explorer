// A Chromium window on the user's computer, for a window whose extensions run elsewhere (dev
// container, SSH, WSL). VS Code's own companion extension, which runs on the user's computer, starts
// the browser and passes its DevTools protocol on to a WebSocket we offer here.

import { randomInt } from "node:crypto";
import * as vscode from "vscode";
import type { ForwardedPorts } from "../../shared/forwardedPorts.js";
import type { Browser } from "../types.js";
import { chromiumArguments, namesOwnProfile } from "./browserArguments.js";
import { wait, WindowLostError } from "./browserWindow.js";
import type { CdpTransport } from "./cdpHub.js";
import { ChromiumWindow } from "./chromiumWindow.js";
import { RelayServer } from "./relayServer.js";

/** Includes the time the browser on the user's computer takes to start. */
const CONNECT_TIMEOUT_MS = 20_000;
const END_TIMEOUT_MS = 5_000;
/** How long a browser that is just being closed may keep the next one waiting. */
const BUSY_TIMEOUT_MS = 2_000;
const RELAY = "browser";

/** Resolves when the running browser has ended. The companion has one profile per workspace, so one browser at a time. */
let running: Promise<void> | undefined;

export async function openRemoteWindow(
  browser: Browser,
  ports: ForwardedPorts,
  options: { privateWindow: boolean; extraArgs: string[] },
): Promise<ChromiumWindow> {
  if (vscode.env.uiKind === vscode.UIKind.Web) {
    throw new Error("VS Code runs in a browser here");
  }
  if (namesOwnProfile(browser)) {
    throw new Error("its arguments name a profile of your own");
  }
  if (running && !(await Promise.race([running.then(() => true), wait(BUSY_TIMEOUT_MS)]))) {
    throw new Error("another program started from this window is using it; only one at a time can");
  }
  const launchId = randomInt(1_000_000, 2 ** 31);
  const kill = (): Thenable<unknown> => vscode.commands.executeCommand("js-debug-companion.kill", { launchId });
  let connected!: (transport: CdpTransport) => void;
  const connection = new Promise<CdpTransport>((resolve) => (connected = resolve));
  const relay = await RelayServer.start((transport) => connected(transport), ports.get(RELAY));
  await ports.set(RELAY, relay.port);
  try {
    await vscode.commands.executeCommand("js-debug-companion.launchAndAttach", {
      type: browser.id === "edge" ? "edge" : "chrome",
      path: relay.companionPath,
      launchId,
      ...(await relayAddress(relay.port)),
      // The profile is the companion's: one per workspace, on the user's computer.
      browserArgs: chromiumArguments(browser, { ...options, platform: process.platform }),
      params: { env: {}, runtimeExecutable: browser.executable ?? "*", userDataDir: true, cwd: null, webRoot: null },
    });
    const transport = await Promise.race([connection, wait(CONNECT_TIMEOUT_MS)]);
    if (!transport) {
      throw new WindowLostError("the browser did not connect");
    }
    const window = new ChromiumWindow(transport, async (ask) => {
      ask();
      await Promise.race([gone, wait(END_TIMEOUT_MS)]);
      await kill();
      relay.dispose();
    });
    const hubClosed = transport.onClose;
    const gone = new Promise<void>((resolve) => {
      transport.onClose = () => {
        hubClosed();
        resolve();
        relay.dispose();
      };
    });
    running = gone;
    try {
      await window.ready(CONNECT_TIMEOUT_MS);
    } catch (err) {
      await window.close();
      throw err;
    }
    return window;
  } catch (err) {
    relay.dispose();
    await kill().then(undefined, () => undefined);
    throw err;
  }
}

/** Where the companion reaches the relay from the user's computer. */
async function relayAddress(port: number): Promise<{ proxyUri: string; wslInfo?: object }> {
  const distro = process.env.WSL_DISTRO_NAME;
  if (distro) {
    // The companion then connects from inside WSL; forwarded WSL ports are not reliable.
    return {
      proxyUri: `127.0.0.1:${port}`,
      wslInfo: { execPath: process.execPath, distro, user: process.env.USER },
    };
  }
  const external = await vscode.env.asExternalUri(vscode.Uri.parse(`http://127.0.0.1:${port}`));
  if (external.scheme !== "http" || !/^(localhost|127\.0\.0\.1):\d+$/.test(external.authority)) {
    throw new Error("its port cannot be forwarded to your computer");
  }
  return { proxyUri: external.authority.replace("localhost", "127.0.0.1") };
}
