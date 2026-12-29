import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

type Snippets = Record<string, { prefix: string; body: string[]; description: string }>;
const read = (name: string): Snippets => JSON.parse(readFileSync(`snippets/${name}.json`, "utf8")) as Snippets;

describe("snippets", () => {
  it("has each shortcut once", () => {
    const prefixes = Object.values(read("csharp")).map((s) => s.prefix);
    assert.deepEqual(prefixes.filter((p, i) => prefixes.indexOf(p) !== i), []);
  });

  it("offers the same text in Razor, and only shortcuts that are no word of a page's text", () => {
    const csharp = read("csharp");
    const razor = read("razor");
    assert.deepEqual(Object.values(razor).map((s) => s.prefix), ["prop", "propg", "propfull", "cw"]);
    for (const [name, snippet] of Object.entries(razor)) {
      assert.deepEqual(snippet, csharp[name]);
    }
  });
});
