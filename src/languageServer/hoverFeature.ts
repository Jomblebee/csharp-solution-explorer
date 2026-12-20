/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Adapted from dotnet/vscode-csharp (MIT), src/lsptoolshost/hover/hoverFeature.ts.
//
// Tells Roslyn (5.14 and later, dotnet/roslyn#86272) that this client understands its C# declaration
// marker: the server then starts the declaration in a hover's ```csharp block with U+200B, and the C#
// grammar (dotnet/csharp-tmLanguage#375) colours that line as a declaration instead of as loose code.
// Documentation examples in the same hover are left alone.

import { ClientCapabilities, FeatureState, StaticFeature } from "vscode-languageclient";

export class HoverFeature implements StaticFeature {
  fillClientCapabilities(capabilities: ClientCapabilities): void {
    const textDocument = (capabilities.textDocument ??= {});
    const hover = (textDocument.hover ??= {});
    Object.assign(hover, { _roslyn_supportsCSharpDeclarationMarkers: true });
  }

  initialize(): void {}

  clear(): void {}

  getState(): FeatureState {
    return { kind: "static" };
  }
}
