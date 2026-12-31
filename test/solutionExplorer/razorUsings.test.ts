import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { declaredNamespaces, declaredTypes, namespaceExists, updateRazorNamespaces } from "../../src/solutionExplorer/commands/razorUsings.js";

const move = { from: "App.Enums", to: "App.Entities", types: ["Priority"] };
const [gone, still] = [() => false, () => true];

describe("updateRazorNamespaces", () => {
  it("replaces the using of a namespace that is gone", () => {
    assert.equal(updateRazorNamespaces("@using App\n@using App.Enums\n<p/>\n", [move], gone), "@using App\n@using App.Entities\n<p/>\n");
  });

  it("adds the new one beside a namespace that still exists", () => {
    assert.equal(updateRazorNamespaces("@using App.Enums\r\n<p/>\r\n", [move], still), "@using App.Enums\r\n@using App.Entities\r\n<p/>\r\n");
    assert.equal(updateRazorNamespaces("@using App.Enums", [move], still), "@using App.Enums\n@using App.Entities");
  });

  it("names no namespace twice", () => {
    const text = "@using App.Entities\n@using App.Enums\n<p/>\n";
    assert.equal(updateRazorNamespaces(text, [move, move], gone), "@using App.Entities\n<p/>\n");
    assert.equal(updateRazorNamespaces(text, [move], still), text);
  });

  it("adds every new namespace when types went to several", () => {
    const other = { from: "App.Enums", to: "App.Other", types: ["Status"] };
    assert.equal(updateRazorNamespaces("@using App.Enums;\n", [move, other], gone), "@using App.Entities;\n@using App.Other;\n");
  });

  it("changes qualified names of the moved types only", () => {
    const text = "@using static App.Enums.Priority\n@model App.Enums.Status\n<A T=\"App.Enums.Priority\" U=\"My.App.Enums.Priority\" V=\"App.Enums.PriorityList\" />\n";
    assert.equal(updateRazorNamespaces(text, [move], still), text.replace("static App.Enums", "static App.Entities").replace('T="App.Enums', 'T="App.Entities'));
  });

  it("leaves other files as they are", () => {
    const text = "@using App.EnumsMore\n@using App\n<p>App.Enums</p>\n";
    assert.equal(updateRazorNamespaces(text, [move], gone), text);
  });
});

describe("what a C# file declares", () => {
  it("finds types and namespaces outside comments", () => {
    const code = "// namespace X; class Y\nnamespace A.B;\npublic record struct P(int X);\npublic enum E { }\nclass C { interface I { } }\n";
    assert.deepEqual(declaredTypes(code), ["P", "E", "C", "I"]);
    assert.deepEqual(declaredNamespaces(code), ["A.B"]);
  });

  it("counts the parent of a namespace as existing", () => {
    assert.equal(namespaceExists("A.B", ["A.B.C"]), true);
    assert.equal(namespaceExists("A.B", ["A.Bc", "A"]), false);
  });
});
