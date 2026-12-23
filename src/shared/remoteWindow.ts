import * as vscode from "vscode";

/** Whether the extension runs on another machine than the window: SSH, dev container, WSL, Codespaces. */
export function isRemoteWindow(): boolean {
  return vscode.env.remoteName !== undefined;
}
