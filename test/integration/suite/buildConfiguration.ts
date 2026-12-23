// The language server loads the projects with the chosen build configuration: a condition on it in
// Directory.Build.props, which MSBuild reads before the SDK defaults the property, holds as in a build.

import * as path from "node:path";
import * as vscode from "vscode";
import { scenarioTest, waitFor } from "./harness";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

const workspace = (): string => process.env.CSE_IT_WORKSPACE ?? "";

const PROPS = `<Project>
  <Import Project="$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))" />
  <PropertyGroup Condition="'$(Configuration)' == 'Debug'">
    <DefineConstants>$(DefineConstants);PROPS_SAW_DEBUG</DefineConstants>
  </PropertyGroup>
</Project>
`;

// One error per branch, so each configuration shows that the file was analysed and how.
const PROBE = `namespace TaskFlow.Domain;

public class ConfigurationProbe
{
#if PROPS_SAW_DEBUG
    public int Count() => "text"; // CS0029
#else
    public int Count() => missing; // CS0103
#endif
}
`;

async function serverLoaded(): Promise<true | undefined> {
  const status = await vscode.commands.executeCommand<{ phase?: string; solution?: string; activity?: string }>(
    "csharpSolutionExplorer.internal.languageServerStatus",
  );
  return status.phase === "running" && status.solution && !status.activity ? true : undefined;
}

/** Waits until the probe shows `expected` and not the other branch's error. */
async function probeShows(uri: vscode.Uri, expected: "CS0029" | "CS0103"): Promise<void> {
  await waitFor(`only ${expected} in ConfigurationProbe.cs`, 120_000, () => {
    const codes = vscode.languages
      .getDiagnostics(uri)
      .map((d) => String(typeof d.code === "object" ? d.code.value : d.code))
      .filter((code) => code === "CS0029" || code === "CS0103");
    if (codes.length === 1 && codes[0] === expected) {
      return true;
    }
    throw new Error(`reported: ${codes.join(", ") || "neither"}`);
  });
}

/** Picks Debug (first) or Release (second) in the configuration picker. */
async function selectConfiguration(name: "Debug" | "Release"): Promise<void> {
  const picked = vscode.commands.executeCommand("csharpSolutionExplorer.selectBuildConfiguration");
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  if (name === "Release") {
    await vscode.commands.executeCommand("workbench.action.quickOpenSelectNext");
  }
  await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
  await picked;
}

scenarioTest("single", "the language server follows the build configuration", 600_000, async () => {
  const project = path.join(workspace(), "src", "TaskFlow.Domain");
  const props = path.join(project, "Directory.Build.props");
  const probe = path.join(project, "ConfigurationProbe.cs");
  await waitFor("the language server to load the solution", 590_000, serverLoaded);
  writeFileSync(props, PROPS);
  writeFileSync(probe, PROBE);
  try {
    await vscode.commands.executeCommand("csharpSolutionExplorer.languageServer.restart");
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(probe));
    await vscode.window.showTextDocument(document);
    await probeShows(document.uri, "CS0029");

    for (const [name, expected] of [["Release", "CS0103"], ["Debug", "CS0029"]] as const) {
      const started = Date.now();
      await selectConfiguration(name);
      await probeShows(document.uri, expected);
      console.log(`      ${name} ready ${Date.now() - started - 1_000} ms after the pick`);
    }
  } finally {
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    rmSync(props, { force: true });
    rmSync(probe, { force: true });
  }
});
