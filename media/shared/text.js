// @ts-check
// The little Markdown that setting and property texts use: `code`, **bold**, *emphasis*, [links](https://…)
// and VS Code's `#setting.id#`. Always built from text nodes, never through an HTML path.

(function () {
  "use strict";

  // Stars count only around words, so globs such as `a.*.json` or `**/bin/**` outside of code stay as they are.
  const MARKDOWN =
    /`([^`]+)`|(?<![\w.*/])\*\*([^*\s/][^*]*)\*\*(?![\w*/])|(?<![\w.*/])\*([^*\s]|[^*\s][^*]*[^*\s])\*(?![\w*/])|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

  /**
   * @param {string} text
   * @returns {Array<{ tag?: "code" | "strong" | "em" | "a", text: string, href?: string }>}
   */
  function parts(text) {
    /** @type {Array<{ tag?: "code" | "strong" | "em" | "a", text: string, href?: string }>} */
    const result = [];
    let end = 0;
    for (const match of text.matchAll(MARKDOWN)) {
      if (match.index > end) {
        result.push({ text: text.slice(end, match.index) });
      }
      end = match.index + match[0].length;
      const [, code, strong, em, label, href] = match;
      if (code !== undefined) {
        result.push({ tag: "code", text: code.replace(/^#([\w.]+)#$/, "$1") });
      } else if (strong !== undefined) {
        result.push({ tag: "strong", text: strong });
      } else if (em !== undefined) {
        result.push({ tag: "em", text: em });
      } else {
        result.push({ tag: "a", text: label, href });
      }
    }
    if (end < text.length) {
      result.push({ text: text.slice(end) });
    }
    return result;
  }

  /**
   * @param {string} text
   * @returns {Node[]}
   */
  function nodes(text) {
    // @ts-ignore
    const { el } = window.CseDom;
    return parts(text).map((part) =>
      part.tag ? el(part.tag, { text: part.text, href: part.href }) : document.createTextNode(part.text),
    );
  }

  // @ts-ignore
  globalThis.CseText = { parts, nodes };
})();
