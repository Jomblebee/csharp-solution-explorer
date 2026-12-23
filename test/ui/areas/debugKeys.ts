// F5 and Ctrl+F5 while the focus is in the integrated terminal, where every run there leaves it.
// Nothing is debugged: without a startup project the extension asks for one, which shows that the
// key arrived.

import { type Area } from "../area.js";

const PROMPT = { selector: ".quick-input-widget .quick-input-list .monaco-list-row", text: "TaskFlow.Web" };

export const debugKeys: Area = {
  name: "debug keys",
  open: () => ({
    settings: {
      "csharpSolutionExplorer.debug.enabled": true,
      "csharpSolutionExplorer.debug.f5Console": "integratedTerminal",
      "terminal.integrated.gpuAcceleration": "off",
    },
  }),
  checks: ["F5", process.platform === "darwin" ? "Cmd+F5" : "Ctrl+F5"].map((key) => ({
    name: `${key} in the integrated terminal starts the project`,
    run: async (t) => {
      await t.ui.command("Terminal: Create New Terminal");
      await t.window.see({ selector: ".terminal-wrapper.active .xterm.focus" });
      await t.window.key(key);
      await t.window.see(PROMPT);
      await t.ui.closeQuickInput();
      await t.ui.command("Terminal: Kill All Terminals");
    },
  })),
};
