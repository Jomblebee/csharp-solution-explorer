/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/documentDiagnostics.integration.test.ts

import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { describeDiagnostics, getCode, setDiagnosticSettings, waitForExpectedDiagnostics } from "./diagnosticsHelpers";
import { closeAllEditorsAsync, openFileInWorkspaceAsync, portedTest } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run and these tests change no file.

const NAME = "vscode-csharp: Document Diagnostics Tests > Open document diagnostics >";

let file: vscode.Uri;
const hooks = {
  beforeEach: async (): Promise<void> => {
    file = await openFileInWorkspaceAsync(path.join("src", "app", "diagnostics.cs"));
  },
  afterEach: async (): Promise<void> => {
    await closeAllEditorsAsync();
  },
};

portedTest(
  `${NAME} Compiler and analyzer diagnostics reported for open file when set to OpenFiles (reportInformationAsHint: true)`,
  420_000,
  hooks,
  async () => {
    await setDiagnosticSettings({ scope: "openFiles", reportInformationAsHint: true });

    await waitForExpectedFileDiagnostics((diagnostics) => {
      assert.equal(diagnostics.length, 5, describeDiagnostics(diagnostics));

      assert.equal(getCode(diagnostics[0]), "IDE0005");
      assert.equal(diagnostics[0].message, "Using directive is unnecessary.");
      assert.deepEqual(diagnostics[0].range, new vscode.Range(0, 0, 0, 16));
      assert.equal(diagnostics[0].severity, vscode.DiagnosticSeverity.Hint);

      assert.equal(getCode(diagnostics[1]), "IDE0130");
      assert.equal(diagnostics[1].message, 'Namespace "Foo" does not match folder structure, expected "app"');
      assert.deepEqual(diagnostics[1].range, new vscode.Range(2, 10, 2, 13));
      assert.equal(diagnostics[1].severity, vscode.DiagnosticSeverity.Hint);

      assert.equal(getCode(diagnostics[2]), "CA1822");
      assert.equal(diagnostics[2].message, "Member 'FooBarBar' does not access instance data and can be marked as static");
      assert.deepEqual(diagnostics[2].range, new vscode.Range(6, 20, 6, 29));
      assert.equal(diagnostics[2].severity, vscode.DiagnosticSeverity.Hint);

      assert.equal(getCode(diagnostics[3]), "CS0219");
      assert.equal(diagnostics[3].message, "The variable 'notUsed' is assigned but its value is never used");
      assert.deepEqual(diagnostics[3].range, new vscode.Range(8, 16, 8, 23));
      assert.equal(diagnostics[3].severity, vscode.DiagnosticSeverity.Warning);

      assert.equal(getCode(diagnostics[4]), "IDE0059");
      assert.equal(diagnostics[4].message, "Unnecessary assignment of a value to 'notUsed'");
      assert.deepEqual(diagnostics[4].range, new vscode.Range(8, 16, 8, 23));
      assert.equal(diagnostics[4].severity, vscode.DiagnosticSeverity.Hint);
    }, file);
  },
);

portedTest(
  `${NAME} Compiler and analyzer diagnostics reported for open file when set to OpenFiles (reportInformationAsHint: false)`,
  420_000,
  hooks,
  async () => {
    await setDiagnosticSettings({ scope: "openFiles", reportInformationAsHint: false });

    await waitForExpectedFileDiagnostics((diagnostics) => {
      assert.equal(diagnostics.length, 5, describeDiagnostics(diagnostics));

      assert.equal(getCode(diagnostics[0]), "IDE0005");
      assert.equal(diagnostics[0].message, "Using directive is unnecessary.");
      assert.deepEqual(diagnostics[0].range, new vscode.Range(0, 0, 0, 16));
      assert.equal(diagnostics[0].severity, vscode.DiagnosticSeverity.Hint);

      assert.equal(getCode(diagnostics[1]), "IDE0130");
      assert.equal(diagnostics[1].message, 'Namespace "Foo" does not match folder structure, expected "app"');
      assert.deepEqual(diagnostics[1].range, new vscode.Range(2, 10, 2, 13));
      assert.equal(diagnostics[1].severity, vscode.DiagnosticSeverity.Information);

      assert.equal(getCode(diagnostics[2]), "CA1822");
      assert.equal(diagnostics[2].message, "Member 'FooBarBar' does not access instance data and can be marked as static");
      assert.deepEqual(diagnostics[2].range, new vscode.Range(6, 20, 6, 29));
      assert.equal(diagnostics[2].severity, vscode.DiagnosticSeverity.Information);

      assert.equal(getCode(diagnostics[3]), "CS0219");
      assert.equal(diagnostics[3].message, "The variable 'notUsed' is assigned but its value is never used");
      assert.deepEqual(diagnostics[3].range, new vscode.Range(8, 16, 8, 23));
      assert.equal(diagnostics[3].severity, vscode.DiagnosticSeverity.Warning);

      assert.equal(getCode(diagnostics[4]), "IDE0059");
      assert.equal(diagnostics[4].message, "Unnecessary assignment of a value to 'notUsed'");
      assert.deepEqual(diagnostics[4].range, new vscode.Range(8, 16, 8, 23));
      assert.equal(diagnostics[4].severity, vscode.DiagnosticSeverity.Information);
    }, file);
  },
);

// Not ported, as they need a setting this extension does not have:
// - "Compiler diagnostics reported for open file when set to FullSolution": compiler and analyzer
//   scope differ; diagnosticsScope sets both alike.
// - "No compiler diagnostics reported for open file when set to None": the same.
// - "Analyzer diagnostics reported for open file when set to FullSolution": the same.
// - "No analyzer diagnostics reported for open file when set to None": the same.

async function waitForExpectedFileDiagnostics(
  assertExpectedDiagnostics: (input: vscode.Diagnostic[]) => void,
  file: vscode.Uri,
): Promise<void> {
  return waitForExpectedDiagnostics((diagnostics) => {
    const fileDiagnostics = diagnostics.find((d) => d[0].toString() === file.toString());
    assert.notEqual(fileDiagnostics, undefined);

    return assertExpectedDiagnostics(fileDiagnostics![1]);
  });
}
