import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { addProjectReference, removeProjectReference, renameInProjectReferences } from "../../../src/solutionExplorer/parsers/csprojWriter.js";
import { parseProjectReferences } from "../../../src/solutionExplorer/parsers/csprojReader.js";

describe("addProjectReference", () => {
  it("appends next to an existing ProjectReference in the same ItemGroup", () => {
    const csproj = [
      `<Project Sdk="Microsoft.NET.Sdk">`,
      `  <ItemGroup>`,
      `    <ProjectReference Include="..\\A\\A.csproj" />`,
      `  </ItemGroup>`,
      `</Project>`,
    ].join("\n");

    const result = addProjectReference(csproj, "..\\B\\B.csproj");

    assert.deepEqual(parseProjectReferences(result).map((r) => r.relativePath), ["../A/A.csproj", "../B/B.csproj"]);
    assert.match(result, /<ItemGroup>\n {4}<ProjectReference Include="\.\.\\A\\A\.csproj" \/>\n {4}<ProjectReference Include="\.\.\\B\\B\.csproj" \/>/);
  });

  it("creates a new ItemGroup before </Project> when none exists", () => {
    const csproj = [`<Project Sdk="Microsoft.NET.Sdk">`, `  <PropertyGroup />`, `</Project>`].join("\n");

    const result = addProjectReference(csproj, "..\\B\\B.csproj");

    assert.deepEqual(parseProjectReferences(result).map((r) => r.relativePath), ["../B/B.csproj"]);
    assert.match(result, /<ItemGroup>\n {4}<ProjectReference Include="\.\.\\B\\B\.csproj" \/>\n {2}<\/ItemGroup>\n<\/Project>/);
  });

  it("preserves CRLF line endings", () => {
    const csproj = `<Project Sdk="Microsoft.NET.Sdk">\r\n  <PropertyGroup />\r\n</Project>`;

    const result = addProjectReference(csproj, "..\\B\\B.csproj");

    assert.ok(result.includes("\r\n"));
    assert.ok(!/[^\r]\n/.test(result), "should not introduce bare LF line endings");
  });
});

describe("removeProjectReference", () => {
  it("removes the matching reference and cleans up the now-empty ItemGroup", () => {
    const csproj = [
      `<Project Sdk="Microsoft.NET.Sdk">`,
      `  <ItemGroup>`,
      `    <ProjectReference Include="..\\A\\A.csproj" />`,
      `  </ItemGroup>`,
      `</Project>`,
    ].join("\n");

    const result = removeProjectReference(csproj, "../A/A.csproj");

    assert.deepEqual(parseProjectReferences(result), []);
    assert.ok(!result.includes("<ItemGroup>"), "empty ItemGroup should be removed");
  });

  it("keeps sibling references and the ItemGroup", () => {
    const csproj = [
      `<Project Sdk="Microsoft.NET.Sdk">`,
      `  <ItemGroup>`,
      `    <ProjectReference Include="..\\A\\A.csproj" />`,
      `    <ProjectReference Include="..\\B\\B.csproj" />`,
      `  </ItemGroup>`,
      `</Project>`,
    ].join("\n");

    const result = removeProjectReference(csproj, "..\\A\\A.csproj");

    assert.deepEqual(parseProjectReferences(result).map((r) => r.relativePath), ["../B/B.csproj"]);
    assert.ok(result.includes("<ItemGroup>"));
  });

  it("matches slash-insensitively (backslash in file, forward-slash target)", () => {
    const csproj = [
      `<Project Sdk="Microsoft.NET.Sdk">`,
      `  <ItemGroup>`,
      `    <ProjectReference Include="..\\A\\A.csproj" />`,
      `  </ItemGroup>`,
      `</Project>`,
    ].join("\n");

    assert.deepEqual(parseProjectReferences(removeProjectReference(csproj, "../A/A.csproj")), []);
  });

  it("is a no-op when the reference is absent", () => {
    const csproj = [
      `<Project Sdk="Microsoft.NET.Sdk">`,
      `  <ItemGroup>`,
      `    <ProjectReference Include="..\\A\\A.csproj" />`,
      `  </ItemGroup>`,
      `</Project>`,
    ].join("\n");

    assert.equal(removeProjectReference(csproj, "..\\Z\\Z.csproj"), csproj);
  });
});

describe("renameInProjectReferences", () => {
  const src = path.resolve("repo", "src");
  const moves = [
    { from: path.join(src, "Old", "Old.csproj"), toName: "New.csproj" },
    { from: path.join(src, "Old"), toName: "New" },
  ];
  const rename = (include: string, dir = "App", ignoreCase = true): string => {
    const text = (value: string): string => `<Project>\r\n  <ItemGroup>\n <ProjectReference  Include = "${value}"/>\r\n</Project>`;
    const result = renameInProjectReferences(text(include), path.join(src, dir), moves, ignoreCase);
    const value = /"([^"]*)"/.exec(result)![1];
    assert.equal(result, text(value), "only the path may change");
    return value;
  };

  for (const [include, expected] of [
    ["..\\Old\\Old.csproj", "..\\New\\New.csproj"],
    ["../Old/Old.csproj", "../New/New.csproj"],
    ["..\\Old/Old.csproj", "..\\New/New.csproj"],
    ["..\\..\\src\\.\\Old\\Old.csproj", "..\\..\\src\\.\\New\\New.csproj"],
    ["..\\old\\OLD.CSPROJ", "..\\New\\New.csproj"],
    ["..\\%4Fld\\&#79;ld.csproj", "..\\New\\New.csproj"],
    ["..\\R&amp;D\\R&amp;D.csproj; ..\\Old\\Old.csproj ;", "..\\R&amp;D\\R&amp;D.csproj; ..\\New\\New.csproj ;"],
  ]) {
    it(`changes ${include}`, () => assert.equal(rename(include), expected));
  }

  for (const include of [
    "..\\Older\\Old.csproj",
    "..\\Lib\\Old.csproj",
    "Old\\Old.csproj",
    "$(SrcDir)\\Old\\Old.csproj",
    "..\\$(Name)\\..\\Old\\Old.csproj",
    "..\\Old\\*.csproj",
    "C:\\repo\\src\\Old\\Old.csproj",
    "",
  ]) {
    it(`leaves ${include || "an empty value"} alone`, () => assert.equal(rename(include), include));
  }

  it("respects the case where the file system does", () => {
    assert.equal(rename("..\\old\\Old.csproj", "App", false), "..\\old\\Old.csproj");
    assert.equal(rename("..\\Old\\Old.csproj", "App", false), "..\\New\\New.csproj");
  });

  it("changes the renamed project's own paths only where they go through its folder", () => {
    assert.equal(rename("..\\Lib\\Lib.csproj", "Old"), "..\\Lib\\Lib.csproj");
    assert.equal(rename("Sub\\..\\..\\Lib\\Lib.csproj", "Old"), "Sub\\..\\..\\Lib\\Lib.csproj");
    assert.equal(rename("..\\Old\\Gen\\Gen.csproj", "Old"), "..\\New\\Gen\\Gen.csproj");
  });

  it("changes Update, Remove and single quotes, but no comment and no other element", () => {
    const text = (name: string): string =>
      `<ProjectReference Condition="1 > 0" Update='..\\${name}\\${name}.csproj'><Private>false</Private></ProjectReference>` +
      `<ProjectReference Remove="../${name}/${name}.csproj" />` +
      `<!-- <ProjectReference Include="..\\Old\\Old.csproj" /> --><None Include="..\\Old\\Old.csproj" />`;
    assert.equal(renameInProjectReferences(text("Old"), path.join(src, "App"), moves, true), text("New"));
  });
});
