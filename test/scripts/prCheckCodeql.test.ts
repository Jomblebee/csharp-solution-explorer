import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { blocks, changedLanguages, describeAlerts, newAlerts, readAlerts, type Alert } from "../../scripts/prCheck/codeqlAlerts.js";
import { bundleAsset, bundleUrl, toolCache, versionOfTag } from "../../scripts/prCheck/codeqlBundle.js";

const result = (ruleId: string, uri: string, startLine: number, hash: string) => ({
  ruleId,
  message: { text: "Uses [this value](1).\nUses [this value](2)." },
  locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine } } }],
  partialFingerprints: { primaryLocationLineHash: hash },
});

const sarif = JSON.stringify({
  runs: [
    {
      tool: {
        driver: {
          rules: [
            { id: "js/redos", properties: { "security-severity": "7.5", "problem.severity": "error" } },
            { id: "js/sanitize", properties: { "security-severity": "6.1", "problem.severity": "error" } },
          ],
        },
        extensions: [{ rules: [{ id: "js/quality", properties: { "problem.severity": "error" } }] }, {}],
      },
      results: [result("js/sanitize", "test/a%20b.ts", 9, "s:1"), result("js/redos", "src/x.ts", 139, "r:1"), result("js/quality", "src/x.ts", 3, "q:1")],
    },
  ],
});

describe("readAlerts", () => {
  it("reads place, severity as GitHub names it, and a plain message", () => {
    assert.deepEqual(
      readAlerts(sarif).map((a) => [a.path, a.line, a.rule, a.severity, blocks(a)]),
      [
        // A security rule counts by its score: GitHub shows this one but does not fail on it.
        ["test/a b.ts", 9, "js/sanitize", "medium", false],
        ["src/x.ts", 139, "js/redos", "high", true],
        ["src/x.ts", 3, "js/quality", "error", true],
      ],
    );
    assert.equal(readAlerts(sarif)[0].message, "Uses this value.");
  });

  it("lists what fails the check first", () => {
    assert.deepEqual(
      describeAlerts(readAlerts(sarif)).map((line) => line.split("  ")[0]),
      ["✘ src/x.ts:3", "✘ src/x.ts:139", "! test/a b.ts:9"],
    );
  });
});

describe("newAlerts", () => {
  const alert = (path: string, line: number, fingerprint: string): Alert => ({ rule: "r", severity: "high", path, line, message: "", fingerprint });

  it("ignores an alert that only moved, reports another one like it", () => {
    const base = [alert("a.ts", 10, "h:1")];
    assert.deepEqual(newAlerts([alert("a.ts", 25, "h:1")], base), []);
    assert.equal(newAlerts([alert("a.ts", 25, "h:1"), alert("a.ts", 26, "h:1")], base).length, 1);
    assert.equal(newAlerts([alert("b.ts", 10, "h:1")], base).length, 1);
  });
});

describe("changedLanguages", () => {
  it("scans only what a change can affect", () => {
    assert.deepEqual(changedLanguages(["README.md", "src/a.ts"]), ["javascript-typescript"]);
    assert.deepEqual(changedLanguages([".github/workflows/ci.yml", "samples/x/A.razor"]), ["actions", "csharp"]);
    assert.deepEqual(changedLanguages(["docs/a.md", "media/x.css"]), []);
  });
});

describe("the CodeQL bundle", () => {
  it("knows the builds, and the systems without one", () => {
    assert.equal(bundleAsset({ platform: "darwin", arch: "arm64" }).name, "codeql-bundle-osx64.tar.zst");
    assert.throws(() => bundleAsset({ platform: "win32", arch: "arm64" }), /no CodeQL bundle/);
    assert.equal(bundleUrl("x.tar.zst", "2.1.0"), "https://github.com/github/codeql-action/releases/download/codeql-bundle-v2.1.0/x.tar.zst");
  });

  it("reads only bundle releases", () => {
    assert.equal(versionOfTag("codeql-bundle-v2.1.0"), "2.1.0");
    assert.throws(() => versionOfTag("v4.31.9"), /Not a CodeQL bundle/);
  });

  it("is cached outside of the checkout", () => {
    assert.equal(toolCache("darwin", {}, "/Users/me"), "/Users/me/Library/Caches/csharp-solution-explorer");
    assert.equal(toolCache("linux", { XDG_CACHE_HOME: "/c" }, "/home/me"), "/c/csharp-solution-explorer");
  });
});
