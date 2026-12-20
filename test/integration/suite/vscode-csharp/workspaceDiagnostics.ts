/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), test/lsptoolshost/integrationTests/workspaceDiagnostics.integration.test.ts

import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { describeDiagnostics, getCode, setDiagnosticSettings, waitForExpectedDiagnostics } from "./diagnosticsHelpers";
import { portedTest } from "./integrationHelpers";

// Not ported: afterAll's testAssetWorkspace.cleanupWorkspace (git clean/checkout of the asset);
// the runner copies a fresh workspace each run and these tests change no file.

const NAME = "vscode-csharp: Workspace Diagnostic Tests > Full solution diagnostics >";

portedTest(
  `${NAME} Compiler and analyzer diagnostics reported for closed files when set to FullSolution (reportInformationAsHint: true)`,
  420_000,
  {},
  async () => {
    await setDiagnosticSettings({ scope: "fullSolution", reportInformationAsHint: true });

    await waitForExpectedDiagnostics((diagnostics) => {
      assert.ok(diagnostics.length > 2, `expected more than 2 files with diagnostics, got ${diagnostics.length}`);

      const diagnosticsInDiagnosticsCs = diagnostics
        .filter(([uri]) => uri.fsPath.endsWith("diagnostics.cs"))
        .flatMap(([, diagnostics]) => diagnostics);
      const diagnosticsInCompletionCs = diagnostics
        .filter(([uri]) => uri.fsPath.endsWith("completion.cs"))
        .flatMap(([, diagnostics]) => diagnostics);

      assert.equal(diagnosticsInDiagnosticsCs.length, 5, describeDiagnostics(diagnosticsInDiagnosticsCs));
      assert.equal(diagnosticsInCompletionCs.length, 5, describeDiagnostics(diagnosticsInCompletionCs));

      // Compiler diagnostic in diagnostics.cs
      assert.equal(getCode(diagnosticsInDiagnosticsCs[3]), "CS0219");
      assert.equal(diagnosticsInDiagnosticsCs[3].message, "The variable 'notUsed' is assigned but its value is never used");
      assert.deepEqual(diagnosticsInDiagnosticsCs[3].range, new vscode.Range(8, 16, 8, 23));
      assert.equal(diagnosticsInDiagnosticsCs[3].severity, vscode.DiagnosticSeverity.Warning);

      // Analyzer diagnostic in diagnostics.cs
      assert.equal(getCode(diagnosticsInDiagnosticsCs[2]), "CA1822");
      assert.equal(
        diagnosticsInDiagnosticsCs[2].message,
        "Member 'FooBarBar' does not access instance data and can be marked as static",
      );
      assert.deepEqual(diagnosticsInDiagnosticsCs[2].range, new vscode.Range(6, 20, 6, 29));
      assert.equal(diagnosticsInDiagnosticsCs[2].severity, vscode.DiagnosticSeverity.Hint);

      // Analyzer diagnostic in completion.cs
      assert.equal(getCode(diagnosticsInCompletionCs[0]), "IDE0005");
      assert.equal(diagnosticsInCompletionCs[0].message, "Using directive is unnecessary.");
      assert.deepEqual(diagnosticsInCompletionCs[0].range, new vscode.Range(0, 0, 0, 13));
      assert.equal(diagnosticsInCompletionCs[0].severity, vscode.DiagnosticSeverity.Hint);
    });
  },
);

portedTest(
  `${NAME} Compiler and analyzer diagnostics reported for closed files when set to FullSolution (reportInformationAsHint: false)`,
  420_000,
  {},
  async () => {
    await setDiagnosticSettings({ scope: "fullSolution", reportInformationAsHint: false });

    await waitForExpectedDiagnostics((diagnostics) => {
      assert.ok(diagnostics.length > 2, `expected more than 2 files with diagnostics, got ${diagnostics.length}`);

      const diagnosticsInDiagnosticsCs = diagnostics
        .filter(([uri]) => uri.fsPath.endsWith("diagnostics.cs"))
        .flatMap(([, diagnostics]) => diagnostics);
      const diagnosticsInCompletionCs = diagnostics
        .filter(([uri]) => uri.fsPath.endsWith("completion.cs"))
        .flatMap(([, diagnostics]) => diagnostics);

      assert.equal(diagnosticsInDiagnosticsCs.length, 5, describeDiagnostics(diagnosticsInDiagnosticsCs));
      assert.equal(diagnosticsInCompletionCs.length, 5, describeDiagnostics(diagnosticsInCompletionCs));

      // Compiler diagnostic in diagnostics.cs
      assert.equal(getCode(diagnosticsInDiagnosticsCs[3]), "CS0219");
      assert.equal(diagnosticsInDiagnosticsCs[3].message, "The variable 'notUsed' is assigned but its value is never used");
      assert.deepEqual(diagnosticsInDiagnosticsCs[3].range, new vscode.Range(8, 16, 8, 23));
      assert.equal(diagnosticsInDiagnosticsCs[3].severity, vscode.DiagnosticSeverity.Warning);

      // Analyzer diagnostic in diagnostics.cs
      assert.equal(getCode(diagnosticsInDiagnosticsCs[2]), "CA1822");
      assert.equal(
        diagnosticsInDiagnosticsCs[2].message,
        "Member 'FooBarBar' does not access instance data and can be marked as static",
      );
      assert.deepEqual(diagnosticsInDiagnosticsCs[2].range, new vscode.Range(6, 20, 6, 29));
      assert.equal(diagnosticsInDiagnosticsCs[2].severity, vscode.DiagnosticSeverity.Information);

      // Analyzer diagnostic in completion.cs
      assert.equal(getCode(diagnosticsInCompletionCs[0]), "IDE0005");
      assert.equal(diagnosticsInCompletionCs[0].message, "Using directive is unnecessary.");
      assert.deepEqual(diagnosticsInCompletionCs[0].range, new vscode.Range(0, 0, 0, 13));
      assert.equal(diagnosticsInCompletionCs[0].severity, vscode.DiagnosticSeverity.Hint);
    });
  },
);

// Not ported, as they need a setting this extension does not have:
// - "No compiler diagnostics reported for closed files when set to OpenFiles" / "... set to None":
//   compiler and analyzer scope differ; diagnosticsScope sets both alike.
// - "No analyzer diagnostics reported for closed files when set to OpenFiles" / "... set to None":
//   the same.
