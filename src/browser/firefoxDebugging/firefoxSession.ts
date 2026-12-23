// VS Code's debug session for C# in a Firefox or Ladybird window, and the programs it needs.

import { existsSync } from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import * as vscode from "vscode";
import { getAssetsFilePath } from "../../solutionExplorer/parsers/projectAssetsReader.js";
import { startBrowserBridge } from "./browserBridge.js";
import { findDebugProxy, startDebugProxy } from "./debugProxyHost.js";
import { showEmptyPage } from "./emptyPage.js";
import { FirefoxDebugger } from "./firefoxDebugger.js";
import { LadybirdTranslator } from "./ladybirdTranslator.js";

/** Contributed in package.json; only ever started from here. */
export const FIREFOX_DEBUG_TYPE = "csharp-firefox";
/** How long the page waits for the debugger before it is shown without breakpoints. */
const READY_TIMEOUT_MS = 15_000;

/** The debugging port a browser of ours was started with. */
export interface FirefoxEndpoint {
  port: number;
  ladybird: boolean;
}

export interface FirefoxSession {
  session: vscode.DebugSession | undefined;
  navigate(url: string): Promise<void>;
  dispose(): void;
}

/** Debuggers waiting for the session VS Code creates for them. */
const debuggers = new Map<string, (send: (message: object) => void) => FirefoxDebugger>();

export function registerFirefoxDebugType(): vscode.Disposable {
  return vscode.debug.registerDebugAdapterDescriptorFactory(FIREFOX_DEBUG_TYPE, {
    createDebugAdapterDescriptor: (session) => {
      const create = debuggers.get(session.configuration.cseMarker as string);
      if (!create) {
        throw new Error("This debugger is started by F5 on a Blazor WebAssembly project.");
      }
      const messages = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
      const firefox = create((message) => messages.fire(message as vscode.DebugProtocolMessage));
      return new vscode.DebugAdapterInlineImplementation({
        onDidSendMessage: messages.event,
        handleMessage: (message) => firefox.handle(message as Parameters<FirefoxDebugger["handle"]>[0]),
        dispose: () => {
          firefox.dispose();
          messages.dispose();
        },
      });
    },
  });
}

/** The .NET debug proxy of a project; undefined when its .NET version has none. */
export const projectDebugProxy = (project: string): string | undefined => findDebugProxy(getAssetsFilePath(path.dirname(project)));

/** Connects VS Code to the browser. Resolves when the page may be loaded; fails when it cannot be debugged. */
export async function attachFirefoxDebugger(options: {
  program: vscode.DebugSession;
  proxyHost: string;
  endpoint: FirefoxEndpoint;
  log: (text: string) => void;
}): Promise<FirefoxSession> {
  const { program, proxyHost, endpoint, log } = options;
  const disposables: { dispose: () => void }[] = [];
  const dispose = (): void => disposables.splice(0).forEach((disposable) => disposable.dispose());
  const marker = `${program.id}:${endpoint.port}:${Date.now()}`;
  let session: vscode.DebugSession | undefined;
  let firefox: FirefoxDebugger | undefined;
  try {
    if (!existsSync(proxyHost)) {
      throw new Error(`${proxyHost} is missing.`);
    }
    await showEmptyPage(endpoint.port);
    const bridge = await startBrowserBridge(endpoint.port, { pageGone: () => firefox?.pageGone(), runtimeFound: () => firefox?.runtimeSeen() }, endpoint.ladybird ? () => new LadybirdTranslator() : undefined);
    disposables.push(bridge);
    const proxy = await startDebugProxy(proxyHost, bridge.port, log);
    disposables.push(proxy);
    debuggers.set(marker, (send) => (firefox = new FirefoxDebugger(proxy.port, send, log)));
    disposables.push(
      vscode.debug.onDidStartDebugSession((started) => {
        if (started.configuration.cseMarker === marker) {
          session = started;
        }
      }),
    );
    const started = await vscode.debug.startDebugging(
      program.workspaceFolder,
      { type: FIREFOX_DEBUG_TYPE, request: "attach", name: `${program.name} (browser)`, cseMarker: marker },
      {
        parentSession: program,
        lifecycleManagedByParent: true,
        consoleMode: vscode.DebugConsoleMode.MergeWithParent,
        compact: true,
      },
    );
    const connected = firefox;
    if (!started || !connected) {
      throw new Error("The debug session of the browser did not start.");
    }
    await Promise.race([connected.ready, new Promise((resolve) => setTimeout(resolve, READY_TIMEOUT_MS))]);
    return { session, navigate: (url) => connected.navigate(url), dispose };
  } catch (err) {
    dispose();
    throw err;
  } finally {
    debuggers.delete(marker);
  }
}

/** A port nobody uses right now. */
export async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
