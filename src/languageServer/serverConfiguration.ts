// What we answer when the Roslyn server pulls its options with `workspace/configuration`. The server
// asks with editorconfig-style names such as `csharp|inlay_hints.csharp_enable_inlay_hints_for_types`;
// `null` leaves the server's own default. Free of `vscode` so it is unit-tested.

/** Reads `csharpSolutionExplorer.languageServer.<key>`. */
export type ReadSetting = <T>(key: string, fallback: T) => T;

/**
 * Setting groups the server reads again after `workspace/didChangeConfiguration`, which the client
 * sends on its own: changing them needs no restart.
 */
export const LIVE_SETTINGS = ["inlayHints", "codeLens", "navigation", "formatting"] as const;

type ParameterNames = "none" | "literals" | "all";
type Types = "none" | "var" | "all";

const parameterNames = (read: ReadSetting): ParameterNames => read<ParameterNames>("inlayHints.parameterNames", "literals");
const anyNames = (read: ReadSetting): boolean => parameterNames(read) !== "none";
const allNames = (read: ReadSetting): boolean => parameterNames(read) === "all";
const types = (read: ReadSetting): Types => read<Types>("inlayHints.types", "var");
const varTypes = (read: ReadSetting): boolean => types(read) !== "none";
const allTypes = (read: ReadSetting): boolean => types(read) === "all";
const scope = (read: ReadSetting): string => read("diagnosticsScope", "openFiles");

const OPTIONS: Record<string, (read: ReadSetting) => string | boolean> = {
  "background_analysis.dotnet_analyzer_diagnostics_scope": scope,
  "background_analysis.dotnet_compiler_diagnostics_scope": scope,
  "code_lens.dotnet_enable_references_code_lens": (read) => read("codeLens.references", true),
  "code_lens.dotnet_enable_tests_code_lens": (read) => read("codeLens.tests", true),
  "formatting.dotnet_organize_imports_on_format": (read) => read("formatting.sortUsings", true),
  "navigation.dotnet_navigate_to_decompiled_sources": (read) => read("navigation.decompiledSources", true),
  "navigation.dotnet_navigate_to_source_link_and_embedded_sources": (read) => read("navigation.sourceLinkAndEmbeddedSources", true),
  "inlay_hints.dotnet_enable_inlay_hints_for_parameters": anyNames,
  "inlay_hints.dotnet_enable_inlay_hints_for_literal_parameters": anyNames,
  "inlay_hints.dotnet_enable_inlay_hints_for_indexer_parameters": allNames,
  "inlay_hints.dotnet_enable_inlay_hints_for_object_creation_parameters": allNames,
  "inlay_hints.dotnet_enable_inlay_hints_for_other_parameters": allNames,
  // The server's switch for type hints as a whole, then one per kind.
  "inlay_hints.csharp_enable_inlay_hints_for_types": varTypes,
  "inlay_hints.csharp_enable_inlay_hints_for_implicit_variable_types": varTypes,
  "inlay_hints.csharp_enable_inlay_hints_for_lambda_parameter_types": allTypes,
  "inlay_hints.csharp_enable_inlay_hints_for_implicit_object_creation": allTypes,
  "inlay_hints.csharp_enable_inlay_hints_for_collection_expressions": allTypes,
};

/** The value for one requested option, or `null` for the server's default. Only C# is answered. */
export function resolveServerOption(section: string | undefined, read: ReadSetting): string | boolean | null {
  if (!section) {
    return null;
  }
  const pipe = section.indexOf("|");
  if (pipe >= 0 && section.slice(0, pipe) !== "csharp") {
    return null;
  }
  const name = section.slice(pipe + 1);
  return Object.hasOwn(OPTIONS, name) ? OPTIONS[name](read) : null;
}

/** `var name`, `foreach (var name`, `out var name` or a name inside `var (a, b)`, up to the name. */
const BEFORE_VAR_NAME = /(^|[^\w@.])var(\s+|\s*\([^()=;]*)$/;
/** An argument written as a literal: a number, string or character, `true`, `false`, `null`, `default`. */
const LITERAL = /^\s*(-?\.?\d|[$@]*"|'|(true|false|null|default)\b)/;

/**
 * Whether the client shows an inlay hint of a Razor file. The server's Razor handler answers with
 * every hint, whatever the options say, so the settings are applied here, judged by the code around
 * the hint: `line` is its line in the file and `character` its column. `kind` is LSP's: 1 type,
 * 2 parameter.
 */
export function keepRazorInlayHint(kind: number | undefined, line: string, character: number, read: ReadSetting): boolean {
  if (kind !== 2) {
    return allTypes(read) || (varTypes(read) && BEFORE_VAR_NAME.test(line.slice(0, character)));
  }
  // `@page "/x"` gets a `template:` from the generated code; nobody wrote that call.
  if (/^\s*@page\b/.test(line)) {
    return false;
  }
  return allNames(read) || (anyNames(read) && LITERAL.test(line.slice(character)));
}
