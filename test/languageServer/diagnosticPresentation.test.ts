import { describe, it, test } from "node:test";
import assert from "node:assert/strict";
import {
  EDITORCONFIG_CUT_PATH_ISSUE,
  editorConfigCutPathMessage,
  reportInformationAsHint,
  SEVERITY_HINT,
  SEVERITY_INFORMATION,
  isLibrarySource,
} from "../../src/languageServer/diagnosticPresentation.js";

describe("reportInformationAsHint", () => {
  it("turns Information into Hint and leaves errors, warnings and hints alone", () => {
    const error = 0;
    const warning = 1;
    const diagnostics = [
      { severity: error },
      { severity: warning },
      { severity: SEVERITY_INFORMATION },
      { severity: SEVERITY_HINT },
      {},
    ];
    reportInformationAsHint(diagnostics);
    assert.deepEqual(diagnostics, [
      { severity: error },
      { severity: warning },
      { severity: SEVERITY_HINT },
      { severity: SEVERITY_HINT },
      {},
    ]);
  });
});

describe("editorConfigCutPathMessage", () => {
  it("says nothing for a folder without '#' or ';'", () => {
    assert.equal(editorConfigCutPathMessage("/home/me/src/App"), undefined);
    assert.equal(editorConfigCutPathMessage("C:\\Users\\me\\source\\repos\\App"), undefined);
  });

  it("names the folder, the character, IDE0130 and the .NET issue for '#'", () => {
    const message = editorConfigCutPathMessage("/home/me/C# Projects/App");
    assert.ok(message);
    assert.match(message, /The folder \/home\/me\/C# Projects\/App contains '#'/);
    assert.ok(message.includes("IDE0130"));
    assert.ok(message.includes(EDITORCONFIG_CUT_PATH_ISSUE));
  });

  it("says what goes wrong with new Razor components, and what corrects it", () => {
    const message = editorConfigCutPathMessage("/home/me/C# Projects/App") ?? "";
    assert.match(message, /newly added component a wrong namespace/);
    assert.match(message, /Restart Server corrects that; builds are not affected/);
  });

  it("reports ';' too, and the first of the two characters", () => {
    assert.match(editorConfigCutPathMessage("C:\\a;b\\App") ?? "", /contains ';'/);
    assert.match(editorConfigCutPathMessage("/x;y/C#/App") ?? "", /contains ';'/);
  });
});

test("recognises the files the server writes for library definitions", () => {
  const id = "0123456789abcdef0123456789abcdef";
  assert.ok(isLibrarySource(`/tmp/MetadataAsSource/${id}/DecompilationMetadataAsSourceFileProvider/x/Console.cs`));
  assert.ok(isLibrarySource(`C:\\Temp\\MetadataAsSource\\${id}\\x\\Console.cs`));
  assert.ok(!isLibrarySource("/work/MetadataAsSource/Console.cs"));
});
