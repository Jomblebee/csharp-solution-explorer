// The tests ported from dotnet/vscode-csharp, all in the `mscsharp` scenario. The imports register
// them in the order they run: setup waits for the server once; the navigation tests use the server
// as it started; the diagnostics tests come last, as each restarts the server with another scope.

import "./setup";
import "./gotoDefinition";
import "./gotoImplementation";
import "./references";
import "./codelens";
import "./sourceGenerator";
import "./completion";
import "./hover";
import "./signatureHelp";
import "./documentSymbolProvider";
import "./classification";
import "./formatting";
import "./formattingEditorConfig";
import "./onAutoInsert";
import "./codeactions";
import "./workspaceDiagnostics";
import "./documentDiagnostics";
