import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

type Part = { tag?: string; text: string; href?: string };

// The webview's own script; only `nodes` needs a page.
let parts: (text: string) => Part[];
before(async () => {
  const script: string = "../../media/shared/text.js";
  await import(script);
  ({ parts } = (globalThis as unknown as { CseText: { parts: typeof parts } }).CseText);
});

describe("webview texts", () => {
  it("shows code, bold, emphasis and links as such", () => {
    assert.deepEqual(parts("Use **Add…** for `a**`, *not* [this](https://example.org/x#y)."), [
      { text: "Use " },
      { tag: "strong", text: "Add…" },
      { text: " for " },
      { tag: "code", text: "a**" },
      { text: ", " },
      { tag: "em", text: "not" },
      { text: " " },
      { tag: "a", text: "this", href: "https://example.org/x#y" },
      { text: "." },
    ]);
  });

  it("shows a setting reference without its # signs", () => {
    assert.deepEqual(parts("`#files.exclude#`"), [{ tag: "code", text: "files.exclude" }]);
  });

  it("leaves globs, single stars and other links alone", () => {
    for (const text of ["e.g. appsettings.*.json under x.*.cs", "2 * 3 * 4", "**/bin/**", "[x](command:evil)", "a ` b"]) {
      assert.deepEqual(parts(text), [{ text }]);
    }
  });
});
