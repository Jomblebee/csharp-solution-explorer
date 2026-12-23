// C# breakpoints in Blazor WebAssembly: VS Code's browser debugger (js-debug), connected to our
// browser window through the .NET debug proxy that the project's own server offers.

import * as http from "node:http";
import * as https from "node:https";
import * as path from "node:path";
import * as vscode from "vscode";
import type { AppAddress } from "./window/addresses.js";
import type { DebugEndpoint } from "./window/chromiumWindow.js";

export const BROWSER_DEBUG_TYPES = ["pwa-chrome", "chrome"];
const PROXY_PATH = "/_framework/debug/ws-proxy?browser=";
/** How long the page waits for the debugger to set the breakpoints before it is shown without them. */
const READY_TIMEOUT_MS = 15_000;

/**
 * Whether the server has a debug proxy; it answers with where its WebSocket is. Behind a certificate this
 * machine does not trust (common in containers) we cannot ask, so the browser's debugger just tries.
 */
export async function hasDebugProxy(address: AppAddress, endpoint: DebugEndpoint, signal: AbortSignal): Promise<boolean> {
  let answer;
  try {
    answer = await get(`${address.url}${PROXY_PATH}${encodeURIComponent(endpoint.url)}`, signal);
  } catch (err) {
    if (/CERT|SIGNATURE/.test((err as NodeJS.ErrnoException).code ?? "")) {
      return true;
    }
    throw err;
  }
  return answer.status >= 300 && answer.status < 400 && /\/devtools\/browser\//.test(answer.location);
}

function get(url: string, signal: AbortSignal): Promise<{ status: number; location: string }> {
  return new Promise((resolve, reject) => {
    const request = (url.startsWith("https:") ? https : http).request(url, { signal });
    request.on("error", reject);
    request.on("response", (response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0, location: response.headers.location ?? "" });
    });
    request.end();
  });
}

/**
 * Starts the browser's debug session below the program's. Resolves when the breakpoints of the page
 * are set, so that they are hit in start-up code too; undefined when the session did not start.
 */
export async function attachBrowserDebugger(options: {
  program: vscode.DebugSession;
  project: string;
  address: AppAddress;
  endpoint: DebugEndpoint;
}): Promise<vscode.DebugSession | undefined> {
  const { program, project, address, endpoint } = options;
  const { port } = endpoint;
  const name = `${program.name} (browser)`;
  const marker = `${program.id}:${port}:${Date.now()}`;
  let session: vscode.DebugSession | undefined;
  let ready!: () => void;
  const configured = new Promise<void>((resolve) => (ready = resolve));
  const listeners = [
    vscode.debug.onDidStartDebugSession((started) => {
      if (started.configuration.cseMarker === marker && !started.configuration.__pendingTargetId) {
        session = started;
      }
    }),
    ...BROWSER_DEBUG_TYPES.map((type) =>
      vscode.debug.registerDebugAdapterTrackerFactory(type, {
        createDebugAdapterTracker: (child) => ({
          onDidSendMessage: (message: { type?: string; command?: string }) => {
            // The page has a session of its own; the one we start only holds the connection.
            if (message.type === "response" && message.command === "configurationDone" && child.parentSession?.configuration.cseMarker === marker) {
              ready();
            }
          },
        }),
      }),
    ),
  ];
  try {
    const scheme = address.url.startsWith("https:") ? "wss" : "ws";
    const started = await vscode.debug.startDebugging(
      program.workspaceFolder,
      {
        type: "chrome",
        request: "attach",
        name,
        address: "127.0.0.1",
        port,
        url: address.url,
        // Any page of our window, also the empty one before the app is loaded.
        urlFilter: "*",
        webRoot: path.dirname(project),
        // Not js-debug's `{browserInspectUri}`: that is what `/json/version` says, and it does not say this.
        inspectUri: `${address.url.replace(/^https?/, scheme)}${PROXY_PATH}${encodeURIComponent(endpoint.url)}`,
        browserAttachLocation: "workspace",
        cseMarker: marker,
      },
      {
        parentSession: program,
        lifecycleManagedByParent: true,
        consoleMode: vscode.DebugConsoleMode.MergeWithParent,
        compact: true,
      },
    );
    if (!started) {
      return undefined;
    }
    await Promise.race([configured, new Promise((resolve) => setTimeout(resolve, READY_TIMEOUT_MS))]);
    return session;
  } finally {
    listeners.forEach((listener) => listener.dispose());
  }
}
