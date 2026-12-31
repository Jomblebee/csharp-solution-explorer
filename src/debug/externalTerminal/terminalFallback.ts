import * as vscode from "vscode";
import { CONFIG_SECTION } from "../debugSettings.js";

const USE_INTEGRATED = "Always Use Integrated Terminal";
const CHOOSE = "Choose Terminal";

/** Says why the program runs in the integrated terminal although an external one was asked for. */
export function notifyTerminalFallback(reason: string): void {
  void vscode.window
    .showWarningMessage(`No external terminal could be opened: ${reason}. The program runs in the integrated terminal.`, USE_INTEGRATED, CHOOSE)
    .then((choice) => {
      if (choice === USE_INTEGRATED) {
        void vscode.workspace.getConfiguration(CONFIG_SECTION).update("f5Console", "integratedTerminal", vscode.ConfigurationTarget.Global);
      } else if (choice === CHOOSE) {
        void vscode.commands.executeCommand("workbench.action.openSettings", "terminal.external.linuxExec");
      }
    });
}
