// Entry point VS Code loads through --extensionTestsPath. The imports register the tests in the
// order they run: the language-server tests rely on the activation test having waited for the
// extension, the later ones on the server that the first language-server test waited for.

import { runAll } from "./harness";
import "./activation";
import "./activeSolution";
import "./languageServer";
import "./languageServerFeatures";
import "./razorFeatures";
import "./csharpSnippets";
import "./nestedFiles";
import "./adjustNamespaces";
import "./serverOffer";
import "./workspaceDiagnostics";
import "./testExplorer";
import "./debugging";
import "./diagnostics";
import "./externalTerminal";
import "./debugValues";
import "./razorDebugging";
import "./browserLaunch";
import "./hotReload";
import "./discovery";
import "./activeSolutionSwitch";
import "./buildConfiguration";
import "./restoreCheck";
import "./vscode-csharp";

export async function run(): Promise<void> {
  await runAll(process.env.CSE_IT_GREP ?? "", process.env.CSE_IT_SCENARIO ?? "several");
}
