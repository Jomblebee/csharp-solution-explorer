import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  changeNamespaceTarget,
  describeChange,
  findNamespaceDeclaration,
  isAdjustableSource,
} from "../../src/solutionExplorer/commands/namespaceSync.js";

describe("findNamespaceDeclaration", () => {
  it("finds a file-scoped namespace and the exact range of its name", () => {
    const text = "using System;\n\nnamespace TaskFlow.Domain.Entities;\n\npublic class A {}\n";
    const decl = findNamespaceDeclaration(text);
    assert.ok(decl);
    assert.equal(decl.name, "TaskFlow.Domain.Entities");
    assert.equal(text.slice(decl.start, decl.end), "TaskFlow.Domain.Entities");
    assert.equal(decl.fileScoped, true);
  });

  it("finds a block namespace", () => {
    const decl = findNamespaceDeclaration("namespace App.Models\n{\n  class A {}\n}\n");
    assert.deepEqual(decl && { name: decl.name, fileScoped: decl.fileScoped }, { name: "App.Models", fileScoped: false });
  });

  it("ignores namespaces in comments and strings", () => {
    const text = '// namespace Old.Thing;\nvar s = "namespace X;";\nnamespace Real.One;\n';
    assert.equal(findNamespaceDeclaration(text)?.name, "Real.One");
  });

  it("takes letters of any language", () => {
    assert.equal(findNamespaceDeclaration("namespace App.Größe;")?.name, "App.Größe");
  });

  it("gives nothing for no namespace or several", () => {
    assert.equal(findNamespaceDeclaration("class A {}"), undefined);
    assert.equal(findNamespaceDeclaration("namespace A { }\nnamespace B { }"), undefined);
  });
});

describe("changeNamespaceTarget", () => {
  it("reads Roslyn's change-namespace title", () => {
    assert.equal(changeNamespaceTarget("Change namespace to 'TaskFlow.Orders'"), "TaskFlow.Orders");
    assert.equal(changeNamespaceTarget("Move to namespace..."), undefined);
    assert.equal(changeNamespaceTarget("Change namespace to ''"), undefined);
  });

  it("reads it in other languages, with and without quotes", () => {
    assert.equal(changeNamespaceTarget('Namespace in "App.Orders" ändern'), "App.Orders");
    assert.equal(changeNamespaceTarget("Změnit obor názvů na App.Orders"), "App.Orders");
    assert.equal(changeNamespaceTarget("将命名空间更改为“App.Größe”"), "App.Größe");
    assert.equal(changeNamespaceTarget("In globalen Namespace ändern"), undefined);
  });
});

describe("isAdjustableSource", () => {
  it("takes hand-written C# files only", () => {
    assert.equal(isAdjustableSource("/p/Orders/OrderService.cs"), true);
    assert.equal(isAdjustableSource("C:\\p\\Orders\\OrderService.cs"), true);
    assert.equal(isAdjustableSource("/p/obj/Debug/X.cs"), false);
    assert.equal(isAdjustableSource("/p/Form1.Designer.cs"), false);
    assert.equal(isAdjustableSource("/p/Foo.g.cs"), false);
    assert.equal(isAdjustableSource("/p/Page.razor"), false);
  });
});

describe("describeChange", () => {
  it("shows the file first, then the change", () => {
    assert.deepEqual(describeChange({ from: "A.B", to: "A.C" }, "C/X.cs"), { label: "C/X.cs", description: "A.B → A.C" });
  });
});
