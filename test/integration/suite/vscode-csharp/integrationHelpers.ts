/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/integrationHelpers.ts

// Only the helpers the ported tests use. What talks to the Microsoft C# extension (its exports,
// server events, C# Dev Kit) is replaced by this extension's server status; Jest's `expect` by
// node:assert.

import * as assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { EOL } from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { scenarioTest, skippedScenarioTest, waitFor } from "../harness";

const EXTENSION_ID = "jomblebee.jomblebee-csharp-solution-explorer";

/** The fields of the extension's language-server status the ported tests read. */
interface ServerStatusView {
  phase: string;
  activity?: string;
  solution?: string;
}

async function serverStatus(): Promise<ServerStatusView> {
  return vscode.commands.executeCommand<ServerStatusView>("csharpSolutionExplorer.internal.languageServerStatus");
}

/**
 * Whether the server runs and has finished loading the solution: `activity` is cleared by
 * Roslyn's workspace/projectInitializationComplete, the counterpart of the Microsoft extension's
 * ServerState.ProjectInitializationComplete.
 */
async function serverReady(): Promise<boolean> {
  const status = await serverStatus();
  return status.phase === "running" && status.activity === undefined && status.solution !== undefined;
}

/** Waits until the language server has loaded the workspace's solution. */
export async function waitForServerReady(timeoutMs: number): Promise<void> {
  await waitFor("the language server to load the solution", timeoutMs, async () => ((await serverReady()) ? true : undefined));
}

/**
 * Waits for a server restart that is under way or about to start: first until the server leaves
 * its ready state, then until it is ready again. Polls often, since leaving and the start of the new
 * server are far apart (process start, handshake, solution load) but must not slip between polls.
 */
export async function waitForServerRestart(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (await serverReady()) {
    if (Date.now() > deadline) {
      throw new Error("The language server did not restart within 30000 ms");
    }
    await sleep(50);
  }
  await waitForServerReady(timeoutMs);
}

/**
 * The counterpart of `activateCSharpExtension`: the extension is active and its server has loaded
 * the solution. Microsoft's version also restores the workspace (`dotnet restore`) first; this
 * extension restores on the server's request instead, so that is left to it.
 */
export async function activateCSharpExtension(timeoutMs: number): Promise<void> {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is not loaded`);
  await waitFor("the extension to activate", 60_000, () => (extension.isActive ? true : undefined));
  await waitForServerReady(timeoutMs);
}

/**
 * Registers a ported test of the `mscsharp` scenario. `beforeEach` and `afterEach` stand in for
 * Jest's hooks of the same name; `afterEach` runs also when the test fails.
 */
export function portedTest(
  name: string,
  timeoutMs: number,
  hooks: { beforeEach?: () => Promise<void>; afterEach?: () => Promise<void> },
  run: () => Promise<void>,
): void {
  scenarioTest("mscsharp", name, timeoutMs, async () => {
    await hooks.beforeEach?.();
    try {
      await run();
    } finally {
      await hooks.afterEach?.();
    }
  });
}

/**
 * Registers a ported test that is listed as skipped and not run, for a test whose expectations this
 * extension does not meet (a FINDING); the body stays so the test can be turned back on.
 */
export function skippedPortedTest(
  name: string,
  reason: string,
  hooks: { beforeEach?: () => Promise<void>; afterEach?: () => Promise<void> },
  run: () => Promise<void>,
): void {
  skippedScenarioTest("mscsharp", name, reason, async () => {
    await hooks.beforeEach?.();
    try {
      await run();
    } finally {
      await hooks.afterEach?.();
    }
  });
}

export async function openFileInWorkspaceAsync(relativeFilePath: string): Promise<vscode.Uri> {
  const uri = getFilePath(relativeFilePath);
  await vscode.commands.executeCommand("vscode.open", uri);
  return uri;
}

export function getFilePath(relativeFilePath: string): vscode.Uri {
  const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
  const filePath = path.join(root, relativeFilePath);
  if (!existsSync(filePath)) {
    throw new Error(`File ${filePath} does not exist`);
  }

  return vscode.Uri.file(filePath);
}

export async function closeAllEditorsAsync(): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
}

/**
 * Reverts any unsaved changes to the active file.
 * Useful to reset state between tests without fully reloading everything.
 */
export async function revertActiveFile(): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.files.revert");
}

/**
 * The revert part of Microsoft's `testAssetWorkspace.cleanupWorkspace`: reverts every dirty file of
 * the workspace (also those an edit changed without an editor) and closes all editors. Their git
 * clean/checkout of the asset is left out: each run starts from a fresh copy.
 */
export async function revertWorkspaceDocuments(): Promise<void> {
  const workspaceRootPath = vscode.workspace.workspaceFolders![0].uri.fsPath;
  for (const document of vscode.workspace.textDocuments) {
    const relativePath = path.relative(workspaceRootPath, document.uri.fsPath);
    if (
      document.isDirty &&
      document.uri.scheme === "file" &&
      relativePath !== ".." &&
      !relativePath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativePath)
    ) {
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand("workbench.action.files.revert");
      if (document.isDirty) {
        throw new Error(`Failed to revert test fixture document: ${document.uri.fsPath}`);
      }
    }
  }

  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
}

export async function getCompletionsAsync(
  position: vscode.Position,
  triggerCharacter: string | undefined,
  completionsToResolve: number,
): Promise<vscode.CompletionList> {
  const activeEditor = vscode.window.activeTextEditor;
  if (!activeEditor) {
    throw new Error("No active editor");
  }

  return await vscode.commands.executeCommand(
    "vscode.executeCompletionItemProvider",
    activeEditor.document.uri,
    position,
    triggerCharacter,
    completionsToResolve,
  );
}

export async function getCodeLensesAsync(): Promise<vscode.CodeLens[]> {
  const activeEditor = vscode.window.activeTextEditor;
  if (!activeEditor) {
    throw new Error("No active editor");
  }

  // The number of code lens items to resolve.  Set to a high number so we get pretty much everything in the document.
  const resolvedItemCount = 100;

  let tryCount = 0;
  const maxRetryCount = 3;
  do {
    try {
      const result = await executeCodeLensProviderAsync(activeEditor, resolvedItemCount);
      return result;
    } catch (e) {
      tryCount++;
      // It is totally possible that the code lens request is cancelled due to the server returning a content modified error.
      // This is not an error condition - it just means that the server snapshot has moved on and we need to retry the request.
      //
      // This error is not thrown as an error type that matches ours, so we'll check the name of the error to determine if it was a cancellation.
      if (typeof e === "object" && e !== null && (e as { name?: unknown }).name === "Canceled") {
        console.log("CodeLens provider was cancelled, retrying in 1 second");
        await sleep(1000);
      } else {
        console.log("CodeLens provider encountered unexpected error");
        console.log(JSON.stringify(e));
        throw e;
      }
    }
  } while (tryCount < maxRetryCount);
  throw new Error(`Failed to get code lenses after ${maxRetryCount} retries`);
}

async function executeCodeLensProviderAsync(
  activeEditor: vscode.TextEditor,
  resolvedItemCount: number,
): Promise<vscode.CodeLens[]> {
  const codeLenses = await vscode.commands.executeCommand<vscode.CodeLens[]>(
    "vscode.executeCodeLensProvider",
    activeEditor.document.uri,
    resolvedItemCount,
  );
  return codeLenses.sort((a, b) => {
    const rangeCompare = a.range.start.compareTo(b.range.start);
    if (rangeCompare !== 0) {
      return rangeCompare;
    }
    return a.command!.title.localeCompare(b.command!.command);
  });
}

export async function navigate(
  originalPosition: vscode.Position,
  definitionLocations: vscode.Location[],
  expectedFileName: string,
): Promise<void> {
  let subscription: vscode.Disposable | undefined;
  const windowChanged = new Promise<void>((resolve) => {
    subscription = vscode.window.onDidChangeActiveTextEditor((e) => {
      if (e?.document.fileName.includes(expectedFileName)) {
        resolve();
      }
    });
  });

  try {
    await vscode.commands.executeCommand(
      "editor.action.goToLocations",
      vscode.window.activeTextEditor!.document.uri,
      originalPosition,
      definitionLocations,
      "goto",
      "Failed to navigate",
    );

    // Navigation happens asynchronously when a different file is opened, so we need to wait for the window to change.
    await windowChanged;
  } finally {
    subscription?.dispose();
  }

  const fileName = vscode.window.activeTextEditor?.document.fileName ?? "";
  assert.ok(fileName.includes(expectedFileName), `active editor is ${fileName}, expected ${expectedFileName}`);
}

export function sortLocations(locations: vscode.Location[]): vscode.Location[] {
  return locations.sort((a, b) => {
    const uriCompare = a.uri.fsPath.localeCompare(b.uri.fsPath);
    if (uriCompare !== 0) {
      return uriCompare;
    }

    return a.range.start.compareTo(b.range.start);
  });
}

export function findRangeOfString(editor: vscode.TextEditor, stringToFind: string): vscode.Range[] {
  const text = editor.document.getText();
  const matches = [...text.matchAll(new RegExp(stringToFind, "gm"))];
  const ranges = matches.map((match) => {
    const startPos = editor.document.positionAt(match.index!);
    const endPos = editor.document.positionAt(match.index! + stringToFind.length);
    return new vscode.Range(startPos, endPos);
  });
  return ranges;
}

export async function waitForExpectedResult<T>(
  getValue: () => Promise<T> | T,
  duration: number,
  step: number,
  expression: (input: T) => void,
): Promise<void> {
  let value: T;
  let error: unknown = undefined;

  while (duration > 0) {
    value = await getValue();

    try {
      expression(value);
      return;
    } catch (e) {
      error = e;
      // Wait for a bit and try again.
      await new Promise((r) => setTimeout(r, step));
      duration -= step;
    }
  }

  throw new Error(`Polling did not succeed within the alotted duration: ${String(error)}`);
}

export async function sleep(ms = 0): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function expectText(document: vscode.TextDocument, expectedLines: string[]): Promise<void> {
  const expectedText = expectedLines.join(EOL);
  assert.equal(document.getText(), expectedText);
}
