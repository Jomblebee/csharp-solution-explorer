import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { LIVE_SETTINGS, keepRazorInlayHint, resolveServerOption, type ReadSetting } from "../../src/languageServer/serverConfiguration.js";

const settings =
  (values: Record<string, unknown> = {}): ReadSetting =>
  <T>(key: string, fallback: T): T =>
    (values[key] as T | undefined) ?? fallback;

const inlay = (name: string, values?: Record<string, unknown>) =>
  resolveServerOption(`csharp|inlay_hints.${name}`, settings(values));

const type = (kind: string, values?: Record<string, unknown>) => inlay(`csharp_enable_inlay_hints_for_${kind}`, values);
const ALL_TYPE_ONLY = ["lambda_parameter_types", "implicit_object_creation", "collection_expressions"];

test("by default: names of literals, types behind var, both CodeLens kinds", () => {
  assert.equal(inlay("dotnet_enable_inlay_hints_for_parameters"), true);
  assert.equal(inlay("dotnet_enable_inlay_hints_for_literal_parameters"), true);
  assert.equal(inlay("dotnet_enable_inlay_hints_for_other_parameters"), false);
  assert.equal(type("types"), true);
  assert.equal(type("implicit_variable_types"), true);
  for (const kind of ALL_TYPE_ONLY) {
    assert.equal(type(kind), false, kind);
  }
  assert.equal(resolveServerOption("csharp|code_lens.dotnet_enable_references_code_lens", settings()), true);
  assert.equal(resolveServerOption("csharp|code_lens.dotnet_enable_tests_code_lens", settings()), true);
});

test("parameterNames chooses the kinds of argument that get a name", () => {
  const all = { "inlayHints.parameterNames": "all" };
  assert.equal(inlay("dotnet_enable_inlay_hints_for_other_parameters", all), true);
  assert.equal(inlay("dotnet_enable_inlay_hints_for_object_creation_parameters", all), true);
  assert.equal(inlay("dotnet_enable_inlay_hints_for_parameters", { "inlayHints.parameterNames": "none" }), false);
});

test("types: none turns every type hint off, all turns every one on", () => {
  for (const kind of ["types", "implicit_variable_types", ...ALL_TYPE_ONLY]) {
    assert.equal(type(kind, { "inlayHints.types": "none" }), false, kind);
    assert.equal(type(kind, { "inlayHints.types": "all" }), true, kind);
  }
});

/** `|` in the code marks where the hint stands. */
const razor = (kind: 1 | 2, code: string, values?: Record<string, unknown>) => {
  const [before, after] = code.split("|");
  return keepRazorInlayHint(kind, before + after, before.length, settings(values));
};

test("Razor: by default the type hints behind var only", () => {
  for (const code of ["var |name = x;", "foreach (var |item in list)", "int.TryParse(s, out var |n)", "var (a, |b) = pair;", "@{ var |x = 1; }"]) {
    assert.equal(razor(1, code), true, code);
  }
  for (const code of ["var x = list.Where(|t => t);", "Item |x = new();", "var x = new |();", "@foreach (var x in list.Select(|t => t))", "myvar |x"]) {
    assert.equal(razor(1, code), false, code);
  }
  assert.equal(razor(1, "list.Where(|t => t)", { "inlayHints.types": "all" }), true);
  assert.equal(razor(1, "var |name = x;", { "inlayHints.types": "none" }), false);
});

test("Razor: by default names for literals only", () => {
  for (const code of ["F(|1)", "F(|-2.5)", "F(|.5)", 'F(|"a")', 'F(|$"a{b}")', "F(|'c')", "F(|true)", "F(a, |null)", "F(|default)"]) {
    assert.equal(razor(2, code), true, code);
  }
  for (const code of ["F(|name)", "F(|trueValue)", "F(|x => x)", "F(|-x)"]) {
    assert.equal(razor(2, code), false, code);
    assert.equal(razor(2, code, { "inlayHints.parameterNames": "all" }), true, code);
  }
  assert.equal(razor(2, "F(|1)", { "inlayHints.parameterNames": "none" }), false);
});

test("Razor: the hint the generated code puts on a @page line is dropped", () => {
  assert.equal(razor(2, '@page |"/tasks"', { "inlayHints.parameterNames": "all" }), false);
  assert.equal(razor(2, "@attribute [StreamRendering(|true)]"), true);
});

test("other languages and options without a setting keep the server's default", () => {
  assert.equal(resolveServerOption("visual_basic|code_lens.dotnet_enable_references_code_lens", settings()), null);
  assert.equal(inlay("dotnet_suppress_inlay_hints_for_parameters_that_match_method_intent"), null);
  assert.equal(resolveServerOption("projects.dotnet_binary_log_path", settings()), null);
  assert.equal(resolveServerOption("constructor", settings()), null);
  assert.equal(resolveServerOption(undefined, settings()), null);
});

test("every live setting group exists in the manifest", () => {
  const manifest = readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8");
  for (const group of LIVE_SETTINGS) {
    assert.ok(manifest.includes(`"csharpSolutionExplorer.languageServer.${group}.`), group);
  }
});

test("library navigation and sorting usings are on by default", () => {
  const ask = (name: string, values?: Record<string, unknown>) => resolveServerOption(name, settings(values));
  assert.equal(ask("navigation.dotnet_navigate_to_decompiled_sources"), true);
  assert.equal(ask("navigation.dotnet_navigate_to_source_link_and_embedded_sources"), true);
  assert.equal(ask("csharp|formatting.dotnet_organize_imports_on_format"), true);
  assert.equal(ask("csharp|formatting.dotnet_organize_imports_on_format", { "formatting.sortUsings": false }), false);
});
