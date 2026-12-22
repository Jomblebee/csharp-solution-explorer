import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decodeUtf8KeepingBom } from "../../src/shared/utf8.js";
import { applyLaunchSettingsEdit } from "../../src/solutionExplorer/parsers/launchSettingsWriter.js";
import { parseLaunchSettings } from "../../src/solutionExplorer/parsers/launchSettingsReader.js";
import { parseSolutionProjects } from "../../src/nuget/solutionProjects.js";
import { parseProjectReferences, parseSdkAttribute } from "../../src/solutionExplorer/parsers/csprojReader.js";
import { addProjectReference, removeProjectReference } from "../../src/solutionExplorer/parsers/csprojWriter.js";
import { setProperty } from "../../src/solutionExplorer/parsers/csprojPropertyWriter.js";
import { addSlnxFolderEntry, addSlnxProjectEntry } from "../../src/solutionExplorer/parsers/slnxWriter.js";
import { addProjectEntry } from "../../src/solutionExplorer/parsers/slnWriter.js";

const BOM = "\uFEFF";
const PROJECT = `<Project Sdk="Microsoft.NET.Sdk">\r\n  <PropertyGroup>\r\n    <Version>1.0.0</Version>\r\n  </PropertyGroup>\r\n</Project>\r\n`;
const SLNX = `<Solution>\n  <Project Path="A/A.csproj" />\n</Solution>\n`;
const SLN =
  "\r\nMicrosoft Visual Studio Solution File, Format Version 12.00\r\n" +
  'Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "A", "A\\A.csproj", "{11111111-1111-1111-1111-111111111111}"\r\nEndProject\r\nGlobal\r\nEndGlobal\r\n';

describe("decodeUtf8KeepingBom", () => {
  for (const text of [`${BOM}<Project>ü</Project>`, "<Project>ü</Project>", "", BOM]) {
    it(`gives the same bytes back: ${JSON.stringify(text)}`, () => {
      const bytes = new TextEncoder().encode(text);
      assert.equal(decodeUtf8KeepingBom(bytes), text);
      assert.deepEqual(new TextEncoder().encode(decodeUtf8KeepingBom(bytes)), bytes);
    });
  }

  it("gives text that the parsers read as without the BOM", () => {
    assert.deepEqual(parseSolutionProjects(BOM + SLN, false), [{ name: "A", relativePath: "A/A.csproj" }]);
    assert.deepEqual(parseSolutionProjects(BOM + SLNX, true), [{ name: "A", relativePath: "A/A.csproj" }]);
    assert.equal(parseSdkAttribute(BOM + PROJECT), "Microsoft.NET.Sdk");
    assert.equal(parseLaunchSettings(`${BOM}{"profiles":{"a":{"commandName":"Project"}}}`).profiles.length, 1);
  });

  it("gives text that the writers change as without the BOM", () => {
    const edits: [string, (text: string) => string][] = [
      [PROJECT, (text) => addProjectReference(text, "..\\B\\B.csproj")],
      [addProjectReference(PROJECT, "..\\B\\B.csproj"), (text) => removeProjectReference(text, "../B/B.csproj")],
      [PROJECT, (text) => setProperty(text, "Version", "2.0.0").text],
      [PROJECT, (text) => setProperty(text, "Nullable", "enable").text],
      [SLNX, (text) => addSlnxFolderEntry(text, "docs")],
      [SLNX, (text) => addSlnxProjectEntry(text, "B/B.csproj")],
      [SLN, (text) => addProjectEntry(text, "{2150E333-8FDC-42A3-9474-1A3956D46DE8}", "docs", "docs", "{2}")],
      [
        `{"profiles":{"a":{"commandName":"Project"}}}`,
        (text) => applyLaunchSettingsEdit(text, { order: [], profiles: {} }),
      ],
    ];
    for (const [text, edit] of edits) {
      assert.notEqual(edit(text), text);
      assert.equal(edit(BOM + text), BOM + edit(text));
    }
    assert.equal(parseProjectReferences(addProjectReference(BOM + PROJECT, "..\\B\\B.csproj")).length, 1);
  });
});
