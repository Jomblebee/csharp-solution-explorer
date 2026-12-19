import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseInline, parseMarkdown, safeUrl, type ReadmeBlock } from "../../src/nuget/markdown.js";

const text = (value: string) => ({ kind: "text" as const, text: value });
const paragraph = (markdown: string): ReadmeBlock => {
  const blocks = parseMarkdown(markdown);
  assert.equal(blocks.length, 1);
  return blocks[0];
};

describe("safeUrl", () => {
  it("keeps absolute http(s) URLs and trims them", () => {
    assert.equal(safeUrl(" https://x.io/a?b=1&c=2 "), "https://x.io/a?b=1&c=2");
    assert.equal(safeUrl("HTTP://x.io"), "HTTP://x.io");
  });

  it("rejects other schemes, protocol-relative and relative URLs", () => {
    for (const url of ["javascript:evil", "JavaScript:evil", "VBScript:x", "data:image/png;base64,xx", "//evil.io", "/a", "a.png"]) {
      assert.equal(safeUrl(url), undefined, url);
    }
  });
});

describe("parseMarkdown", () => {
  it("parses ATX headings by level", () => {
    assert.deepEqual(parseMarkdown("# Title\n### Deep"), [
      { kind: "heading", level: 1, inlines: [text("Title")] },
      { kind: "heading", level: 3, inlines: [text("Deep")] },
    ]);
  });

  it("joins wrapped lines into one paragraph", () => {
    assert.deepEqual(paragraph("one\ntwo"), { kind: "paragraph", inlines: [text("one two")] });
  });

  it("parses unordered and ordered lists, switching type without a blank line", () => {
    assert.deepEqual(parseMarkdown("- a\n- b\n1. c"), [
      { kind: "list", ordered: false, items: [[text("a")], [text("b")]] },
      { kind: "list", ordered: true, items: [[text("c")]] },
    ]);
  });

  it("keeps fenced code verbatim, without inline parsing, also when unterminated", () => {
    assert.deepEqual(parseMarkdown("```\n<b>& `x` [t](https://x.io) **b**\n```"), [
      { kind: "code", text: "<b>& `x` [t](https://x.io) **b**" },
    ]);
    assert.deepEqual(parseMarkdown("```\nlet x = 1;"), [{ kind: "code", text: "let x = 1;" }]);
  });

  it("keeps raw HTML as plain text: the webview inserts it with textContent", () => {
    assert.deepEqual(paragraph("<script>alert(1)</script>"), {
      kind: "paragraph",
      inlines: [text("<script>alert(1)</script>")],
    });
  });
});

describe("parseInline", () => {
  it("parses inline code, bold and italic", () => {
    assert.deepEqual(parseInline("use `dotnet`, **bold** and *it*"), [
      text("use "),
      { kind: "code", text: "dotnet" },
      text(", "),
      { kind: "text", text: "bold", bold: true },
      text(" and "),
      { kind: "text", text: "it", italic: true },
    ]);
  });

  it("keeps only http(s) links and images, dropping unsafe URLs to their text or alt", () => {
    assert.deepEqual(parseInline("[t](https://x.io)"), [{ kind: "link", href: "https://x.io", children: [text("t")] }]);
    assert.deepEqual(parseInline("[t](javascript:evil)"), [text("t")]);
    assert.deepEqual(parseInline("![a](https://x.io/i.png)"), [{ kind: "image", src: "https://x.io/i.png", alt: "a" }]);
    assert.deepEqual(parseInline("![a](data:image/png;base64,xx)"), [text("a")]);
  });

  it("keeps a URL with & and quotes as it is, with nothing to escape", () => {
    assert.deepEqual(parseInline("[docs](https://x.io/a?b=1&c=2)"), [
      { kind: "link", href: "https://x.io/a?b=1&c=2", children: [text("docs")] },
    ]);
    assert.deepEqual(parseInline(`![" onerror="alert(1)](https://x.io/i.png)`), [
      { kind: "image", src: "https://x.io/i.png", alt: `" onerror="alert(1)` },
    ]);
  });

  it("parses a linked image, the usual README badge", () => {
    assert.deepEqual(parseInline("[![build](https://x.io/b.svg)](https://x.io/ci)"), [
      { kind: "link", href: "https://x.io/ci", children: [{ kind: "image", src: "https://x.io/b.svg", alt: "build" }] },
    ]);
    assert.deepEqual(parseInline("[![build](https://x.io/b.svg)](javascript:x)"), [
      { kind: "image", src: "https://x.io/b.svg", alt: "build" },
    ]);
  });
});
