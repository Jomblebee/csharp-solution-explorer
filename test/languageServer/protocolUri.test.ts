import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { toProtocolUri } from "../../src/languageServer/protocolUri.js";

/** A stand-in for vscode.Uri: encoded and unencoded forms differ as in VS Code. */
function uri(scheme: string, encoded: string, raw: string) {
  return { scheme, toString: (skipEncoding?: boolean) => (skipEncoding ? raw : encoded) };
}

describe("toProtocolUri", () => {
  it("sends a source-generated document's query unencoded, so Roslyn can read its identity", () => {
    const raw = "roslyn-source-generated://p/RegexGenerator.g.cs?documentId=f88b&hintName=RegexGenerator.g.cs";
    const encoded = "roslyn-source-generated://p/RegexGenerator.g.cs?documentId%3Df88b%26hintName%3DRegexGenerator.g.cs";
    assert.equal(toProtocolUri(uri("roslyn-source-generated", encoded, raw)), raw);
  });

  it("keeps the usual encoding for files, e.g. a '#' in the path", () => {
    const encoded = "file:///home/me/C%23%20Solution%20Explorer/App.cs";
    assert.equal(toProtocolUri(uri("file", encoded, "file:///home/me/C# Solution Explorer/App.cs")), encoded);
  });
});
