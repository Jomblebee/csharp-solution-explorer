/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/diagnosticsHelpers.ts

import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { waitForExpectedResult, waitForServerRestart } from "./integrationHelpers";

function sortDiagnostics(diagnostics: vscode.Diagnostic[]): vscode.Diagnostic[] {
  return diagnostics.sort((a, b) => {
    const rangeCompare = a.range.start.compareTo(b.range.start);
    if (rangeCompare !== 0) {
      return rangeCompare;
    }

    return getCode(a).localeCompare(getCode(b));
  });
}

export async function waitForExpectedDiagnostics(
  assertExpectedDiagnostics: (input: [vscode.Uri, vscode.Diagnostic[]][]) => void,
  file?: vscode.Uri,
): Promise<void> {
  const duration = 30 * 1000;
  const step = 500;
  await waitForExpectedResult<[vscode.Uri, vscode.Diagnostic[]][]>(
    () => {
      const diagnostics: [vscode.Uri, vscode.Diagnostic[]][] = [];
      if (file) {
        diagnostics.push([file, sortDiagnostics(vscode.languages.getDiagnostics(file))]);
      } else {
        const allDiagnostics = vscode.languages.getDiagnostics();
        for (const [uri, uriDiagnostics] of allDiagnostics) {
          diagnostics.push([uri, sortDiagnostics(uriDiagnostics)]);
        }
      }

      return diagnostics;
    },
    duration,
    step,
    assertExpectedDiagnostics,
  );
}

/** The values of `csharpSolutionExplorer.languageServer.diagnosticsScope`. */
export type DiagnosticsScope = "openFiles" | "fullSolution" | "none";

/**
 * Microsoft's version takes a compiler scope, an analyzer scope and `reportInformationAsHint`. This
 * extension has one setting, `diagnosticsScope`, that answers both Roslyn scope options alike, so a
 * ported test stands for Microsoft's variant with both scopes set to `scope`.
 * `reportInformationAsHint` is this extension's setting of the same name.
 */
export async function setDiagnosticSettings(options: {
  scope: DiagnosticsScope;
  reportInformationAsHint: boolean;
}): Promise<void> {
  const config = vscode.workspace.getConfiguration("csharpSolutionExplorer.languageServer");

  // Restart the language server to ensure diagnostics are reported with the correct configuration.
  // While in normal user scenarios it isn't necessary to restart the server to pickup diagnostic config changes,
  // we need to do it in integration tests for two reasons:
  //  1. We don't know when the server finishes processing the config change (its sent as a notification from client -> server).
  //  2. Even if we processed the config change, the VSCode API does not provide a way to re-request diagnostics after the config change.
  //
  // This extension restarts its server by itself on any change to a languageServer setting, so a
  // changed scope needs only the update; an unchanged one gets an explicit restart, as Microsoft's
  // helper always does one.
  const scopeChanged = config.get<string>("diagnosticsScope") !== options.scope;
  const hintChanged = config.get<boolean>("reportInformationAsHint") !== options.reportInformationAsHint;
  const restarted = waitForServerRestart(300_000);
  if (!scopeChanged && !hintChanged) {
    void vscode.commands.executeCommand("csharpSolutionExplorer.languageServer.restart");
  }
  // Only what differs is written: each update restarts the server. Should both differ, the second
  // restart may follow the awaited one; the callers poll for the expected diagnostics, so they
  // simply wait for it.
  if (scopeChanged) {
    await config.update("diagnosticsScope", options.scope, vscode.ConfigurationTarget.Workspace);
  }
  if (hintChanged) {
    await config.update("reportInformationAsHint", options.reportInformationAsHint, vscode.ConfigurationTarget.Workspace);
  }
  await restarted;
}

export function getCode(diagnostic: vscode.Diagnostic): string {
  const code = diagnostic.code as { value: string | number; target: vscode.Uri } | undefined;
  assert.notEqual(code, undefined);
  return code!.value.toString();
}

/** The diagnostics as one line each, for an assertion message (not part of Microsoft's helper). */
export function describeDiagnostics(diagnostics: vscode.Diagnostic[]): string {
  const at = (r: vscode.Range): string => `${r.start.line}:${r.start.character}-${r.end.line}:${r.end.character}`;
  return diagnostics
    .map((d) => `${String(typeof d.code === "object" ? d.code.value : d.code)} ${vscode.DiagnosticSeverity[d.severity]} ${at(d.range)} ${d.message}`)
    .join("\n");
}
