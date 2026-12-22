// Operate a VS Code with the extension by hand, one step per call:
//
//   npm run ui -- start [--language-server]
//   npm run ui -- screenshot <file> | click <text> | rightclick <text> | hover <text>
//   npm run ui -- type <text> | key <combo> | command <palette text> | text
//   npm run ui -- stop

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { Window } from "./cdp.js";
import { isRunning, start, stop, uiRoot, type Session } from "./vscode.js";

const sessionFile = path.join(uiRoot, "session.json");

const ACTIONS: Record<string, (window: Window, argument: string) => Promise<unknown>> = {
  screenshot: (window, file) => window.screenshot(file),
  click: (window, text) => window.click({ text }),
  rightclick: (window, text) => window.click({ text }, "right"),
  hover: (window, text) => window.hover({ text }),
  type: (window, text) => window.type(text),
  key: (window, combo) => window.key(combo),
  command: (window, title) => window.command(title),
  text: async (window) => {
    const { workbench, webviews } = await window.text();
    console.log([workbench, ...webviews.map((text) => `--- webview ---\n${text}`)].join("\n"));
  },
};

async function main([action, ...rest]: string[]): Promise<void> {
  const session: Session | undefined = existsSync(sessionFile) ? JSON.parse(readFileSync(sessionFile, "utf8")) : undefined;
  const running = session !== undefined && isRunning(session);
  if (action === "start") {
    if (running) {
      throw new Error(`Already running (PID ${session.pid}); "npm run ui -- stop" ends it.`);
    }
    const started = await start(rest.includes("--language-server"));
    writeFileSync(sessionFile, JSON.stringify(started));
    console.log(`Ready: PID ${started.pid}, debugging port ${started.port}`);
  } else if (action === "stop") {
    if (session) {
      await stop(session.profile);
      rmSync(sessionFile);
    }
    console.log(running ? "Stopped." : "Nothing was running.");
  } else if (action in ACTIONS && (action === "text" || rest.length > 0)) {
    if (!running) {
      throw new Error('Not running; "npm run ui -- start" first.');
    }
    const window = await Window.connect(session.port);
    try {
      await ACTIONS[action](window, rest.join(" "));
    } finally {
      window.close();
    }
  } else {
    throw new Error(`Usage: npm run ui -- start [--language-server] | stop | ${Object.keys(ACTIONS).join(" | ")} <argument>`);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
