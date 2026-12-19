import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import {
  collectMsbuildDiagnostics,
  parseMsbuildDiagnostic,
} from "../../../src/solutionExplorer/buildProblems/msbuildDiagnostics.js";

const proj = "/src/App/App.csproj";

describe("parseMsbuildDiagnostic", () => {
  it("parses a compiler error with an absolute path", () => {
    assert.deepEqual(parseMsbuildDiagnostic(`/src/App/Program.cs(12,5): error CS1002: ; expected [${proj}]`), {
      file: "/src/App/Program.cs",
      line: 12,
      column: 5,
      endLine: 12,
      endColumn: 5,
      severity: "error",
      code: "CS1002",
      message: "; expected",
    });
  });

  it("resolves a relative path against the project folder", () => {
    const d = parseMsbuildDiagnostic(`Pages/Index.razor(3,1): warning RZ10012: Found markup element [${proj}]`);
    assert.equal(d?.file, path.join("/src/App", "Pages/Index.razor"));
    assert.equal(d?.severity, "warning");
  });

  it("reads a full range", () => {
    const d = parseMsbuildDiagnostic(`/src/App/A.cs(4,9,4,14): warning CS0168: unused [${proj}]`);
    assert.deepEqual([d?.line, d?.column, d?.endLine, d?.endColumn], [4, 9, 4, 14]);
  });

  it("pins a tool-level problem to the project file", () => {
    const d = parseMsbuildDiagnostic(`CSC : error CS5001: Program does not contain a static 'Main' method [${proj}]`);
    assert.equal(d?.file, proj);
    assert.equal(d?.line, 0);
    assert.equal(d?.code, "CS5001");
  });

  it("parses a NuGet error on the project file", () => {
    const d = parseMsbuildDiagnostic(`${proj} : error NU1101: Unable to find package Foo. [${proj}]`);
    assert.equal(d?.file, proj);
    assert.equal(d?.message, "Unable to find package Foo.");
  });

  it("parses Windows paths and strips node prefixes and CR", () => {
    const d = parseMsbuildDiagnostic(
      "  1>C:\\src\\App\\Program.cs(1,2): error CS0103: The name 'x' does not exist [C:\\src\\App\\App.csproj]\r",
    );
    assert.equal(d?.file, "C:\\src\\App\\Program.cs");
    assert.equal(d?.message, "The name 'x' does not exist");
  });

  it("accepts an error without a code", () => {
    const d = parseMsbuildDiagnostic(`/src/App/App.csproj : error : Something broke [${proj}]`);
    assert.equal(d?.code, "");
    assert.equal(d?.message, "Something broke");
  });

  it("ignores ordinary output and problems it cannot place", () => {
    assert.equal(parseMsbuildDiagnostic("  App -> /src/App/bin/Debug/net9.0/App.dll"), undefined);
    assert.equal(parseMsbuildDiagnostic("Build succeeded."), undefined);
    assert.equal(parseMsbuildDiagnostic("    0 Error(s)"), undefined);
    assert.equal(parseMsbuildDiagnostic("MSBUILD : error MSB1009: Project file does not exist."), undefined);
  });
});

describe("collectMsbuildDiagnostics", () => {
  it("drops the repeats from the build summary", () => {
    const line = `/src/App/Program.cs(12,5): error CS1002: ; expected [${proj}]`;
    const output = [line, "", "Build FAILED.", "", line, "    0 Warning(s)", "    1 Error(s)"].join("\n");
    assert.equal(collectMsbuildDiagnostics(output).length, 1);
  });

  it("keeps distinct problems in output order", () => {
    const output = [
      `/src/App/B.cs(2,1): warning CS0168: unused [${proj}]`,
      `/src/App/A.cs(1,1): error CS1002: ; expected [${proj}]`,
    ].join("\r\n");
    assert.deepEqual(
      collectMsbuildDiagnostics(output).map((d) => d.code),
      ["CS0168", "CS1002"],
    );
  });
});
