// The UI smoke test: starts VS Code (or VSCodium, see CSE_VSCODE_PATH) with the extension and checks
// its main surfaces the way a user reaches them. A failed check leaves a screenshot in
// .vscode-test/ui/failures/, and the window's logs end up in .vscode-test/ui/logs/.
//
//   npm run test:ui

import { rmSync } from "node:fs";
import * as path from "node:path";
import { Workbench } from "./area.js";
import { Window } from "./cdp.js";
import { root, saveLogs, start, stop, uiRoot } from "./vscode.js";

const row = (text: string) => ({ text, selector: ".monaco-list-row" });
const menuEntry = (text: string) => ({ text, selector: ".monaco-menu .action-label", exact: true });

const CHECKS: [string, (window: Window) => Promise<void>][] = [
  ["Solution Explorer shows TaskFlow and expands", async (window) => {
    await window.click({ selector: '.activitybar [aria-label^="C# Solution Explorer"]' });
    await window.see(row("TaskFlow.slnx"));
    await window.click(row("src"));
    await window.click(row("TaskFlow.Domain"));
    await window.see(row("Dependencies"));
  }],
  ["Project context menu has its main entries", async (window) => {
    await window.click(row("TaskFlow.Domain"), "right");
    for (const entry of ["Build", "Rebuild", "Test", "Manage NuGet Packages...", "Properties"]) {
      await window.see(menuEntry(entry), 5_000);
    }
  }],
  ["Project Properties page renders", async (window) => {
    // The menu of the check before may have closed meanwhile; this one starts over if it does.
    await window.key("Escape");
    await new Workbench(window).menu(["src", "TaskFlow.Domain"], "Properties");
    await window.see({ text: "Assembly name" });
    await window.see({ text: "Target framework(s)" });
  }],
  ["Options page renders its settings", async (window) => {
    await window.command("C# Solution Explorer: Options");
    await window.see({ text: "csharpSolutionExplorer.confirmMove" });
  }],
];

async function main(): Promise<boolean> {
  const failures = path.join(uiRoot, "failures");
  rmSync(failures, { recursive: true, force: true });
  const session = await start();
  let passed = true;
  try {
    const window = await Window.connect(session.port);
    for (const [index, [name, check]] of CHECKS.entries()) {
      try {
        await check(window);
        console.log(`ok   ${name}`);
      } catch (error) {
        passed = false;
        console.log(`FAIL ${name}\n     ${error instanceof Error ? error.message : String(error)}`);
        const file = path.join(failures, `${index + 1}.png`);
        await window.screenshot(file);
        console.log(`     Screenshot: ${path.relative(root, file)}`);
        await window.key("Escape");
      }
    }
    window.close();
  } finally {
    await stop(session.profile);
    saveLogs(session.profile, process.env.CSE_UI_VSIX ? "smoke-vsix" : "smoke");
  }
  return passed;
}

main().then(
  (passed) => process.exit(passed ? 0 : 1),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
