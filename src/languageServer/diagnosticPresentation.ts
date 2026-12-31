// How the language server's diagnostics are shown, and a known .NET bug that hides some of them.
// Kept free of `vscode` so it can be unit-tested.

/** `vscode.DiagnosticSeverity.Information` and `.Hint`, which are fixed numbers in VS Code's API. */
export const SEVERITY_INFORMATION = 2;
export const SEVERITY_HINT = 3;

/**
 * Turns every Information diagnostic into a Hint, in place, as Microsoft's C# extension does by
 * default (`dotnet.diagnostics.reportInformationAsHint`). Suggestions such as CA1822 ("can be
 * static") then show as the faint dots Visual Studio uses instead of a squiggle, and stay out of the
 * Problems panel. Errors, warnings and existing hints are left alone.
 */
export function reportInformationAsHint(diagnostics: { severity?: number }[]): void {
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === SEVERITY_INFORMATION) {
      diagnostic.severity = SEVERITY_HINT;
    }
  }
}

/** The .NET issue behind {@link editorConfigCutPathMessage}. */
export const EDITORCONFIG_CUT_PATH_ISSUE = "https://github.com/dotnet/roslyn/issues/51692";

/**
 * The output line for a solution or project folder whose path holds `#` or `;`, or `undefined` when
 * it holds neither. MSBuild writes the project folder into the generated .editorconfig
 * (`build_property.ProjectDir`) unescaped, and Roslyn reads `#` or `;` there as the start of a
 * comment, so analyzers get a cut-off path: IDE0130 (namespace does not match folder) and others
 * that use the folder report nothing. Every build is affected, `dotnet build` and Visual Studio too.
 * What it does to new Razor components is in generatedConfigSync.ts.
 */
export function editorConfigCutPathMessage(folder: string): string | undefined {
  const character = [...folder].find((c) => c === "#" || c === ";");
  if (character === undefined) {
    return undefined;
  }
  return (
    `[C# Language Server] The folder ${folder} contains '${character}'. A known .NET bug ` +
    `(${EDITORCONFIG_CUT_PATH_ISSUE}) cuts such paths off for analyzers, so rules that compare ` +
    "against the folder, such as IDE0130 (namespace does not match folder structure), report " +
    "nothing here. This happens in every build, also with dotnet build and in Visual Studio. In a " +
    "folder without '#' and ';' these rules work."
  );
}

/**
 * A file the server wrote for Go to Definition into a library (decompiled or taken from the PDB). A
 * restarted server no longer knows it and reports it as a loose file full of errors.
 */
export function isLibrarySource(path: string): boolean {
  return /[\\/]MetadataAsSource[\\/][0-9a-f]{32}[\\/]/.test(path);
}
