import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blankCommentsAndStrings,
  findTypeDeclaration,
} from "../../../src/solutionExplorer/commands/typeDeclaration.js";
import { isCsharpIdentifier } from "../../../src/solutionExplorer/csharpIdentifier.js";

function at(text: string, name: string): string | undefined {
  const offset = findTypeDeclaration(text, name);
  return offset === undefined ? undefined : text.slice(offset, offset + name.length);
}

describe("findTypeDeclaration", () => {
  it("finds each kind of type declaration", () => {
    for (const keyword of ["class", "interface", "struct", "enum", "record", "record class", "record struct"]) {
      const text = `namespace App;\n\npublic ${keyword} Order { }\n`;
      assert.equal(findTypeDeclaration(text, "Order"), text.indexOf("Order {"), keyword);
    }
  });

  it("points at the name, also with modifiers, generics and base types", () => {
    const text = "internal sealed partial class OrderService<T> : IOrderService where T : class\n{\n}";
    assert.equal(findTypeDeclaration(text, "OrderService"), text.indexOf("OrderService<T>"));
  });

  it("does not match a longer name or a mere use of the type", () => {
    assert.equal(findTypeDeclaration("class OrderServiceFactory { }", "OrderService"), undefined);
    assert.equal(findTypeDeclaration("var s = new OrderService();", "OrderService"), undefined);
  });

  it("ignores declarations inside comments and strings", () => {
    const text = [
      "// class Order is old",
      "/* public class Order {} */",
      'var s = "class Order";',
      'var v = @"class Order ""quoted""";',
      'var r = """class Order""";',
      "public class Order { }",
    ].join("\n");
    assert.equal(at(text, "Order"), "Order");
    assert.equal(findTypeDeclaration(text, "Order"), text.lastIndexOf("Order"));
  });

  it("returns undefined for a file without the type or an invalid name", () => {
    assert.equal(findTypeDeclaration("public class Other { }", "Order"), undefined);
    assert.equal(findTypeDeclaration("public class Order { }", "Order-1"), undefined);
  });
});

describe("findTypeDeclaration with non-ASCII names", () => {
  it("finds the declaration", () => {
    assert.equal(at("public class Überprüfung { }", "Überprüfung"), "Überprüfung");
    assert.equal(at("record struct Straße(int Länge);", "Straße"), "Straße");
  });

  it("does not match a name that goes on with a non-ASCII letter", () => {
    assert.equal(findTypeDeclaration("class Caf\u00e9 { }", "Caf"), undefined);
    assert.equal(findTypeDeclaration("\u00fcclass Order { }", "Order"), undefined);
  });
});

describe("blankCommentsAndStrings", () => {
  it("keeps the length and the line breaks", () => {
    const text = 'a // x\nb "y\\"z" c /* w\n */ d';
    const blanked = blankCommentsAndStrings(text);
    assert.equal(blanked.length, text.length);
    assert.equal(blanked.split("\n").length, text.split("\n").length);
    assert.equal(blanked.replace(/\s+/g, ""), "abcd");
  });

  it("handles char literals with escaped quotes", () => {
    assert.equal(blankCommentsAndStrings("x = '\\''; class A").trim().endsWith("class A"), true);
  });
});

describe("isCsharpIdentifier", () => {
  it("accepts identifiers only", () => {
    assert.equal(isCsharpIdentifier("OrderService"), true);
    assert.equal(isCsharpIdentifier("_Internal2"), true);
    assert.equal(isCsharpIdentifier("Überprüfung"), true);
    assert.equal(isCsharpIdentifier("Zähler\u0308"), true);
    assert.equal(isCsharpIdentifier("\u0308Order"), false);
    assert.equal(isCsharpIdentifier("Order-Service"), false);
    assert.equal(isCsharpIdentifier("Order😀"), false);
    assert.equal(isCsharpIdentifier("2Order"), false);
    assert.equal(isCsharpIdentifier("Order.Service"), false);
  });
});
