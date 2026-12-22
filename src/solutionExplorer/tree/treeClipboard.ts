import * as vscode from "vscode";
import { FsGroup } from "../types.js";

export type ClipboardMode = "copy" | "cut";

interface ClipboardState {
  entries: FsGroup[];
  mode: ClipboardMode;
}

/** Context key toggled so the Paste menu item only shows when the clipboard holds something. */
const CONTEXT_KEY = "csharpSolutionExplorer.clipboardHasItems";

let state: ClipboardState | undefined;

export function setClipboard(entries: FsGroup[], mode: ClipboardMode): void {
  state = entries.length > 0 ? { entries, mode } : undefined;
  void vscode.commands.executeCommand("setContext", CONTEXT_KEY, state !== undefined);
}

export function getClipboard(): ClipboardState | undefined {
  return state;
}

export function clearClipboard(): void {
  state = undefined;
  void vscode.commands.executeCommand("setContext", CONTEXT_KEY, false);
}
