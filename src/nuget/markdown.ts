// A deliberately tiny Markdown parser for package READMEs. NuGet READMEs are untrusted third-party
// content shown in a webview, so correctness matters less than safety. The parser produces plain
// data (blocks and inline runs), never HTML: the webview builds the elements itself and puts every
// piece of README text in through textContent, so no README can inject markup, whatever it
// contains. Link and image URLs are restricted to http(s) here and checked again in the webview.
// This avoids a Markdown runtime dependency (OSS rule). Not CommonMark-complete by design.

export type ReadmeInline =
  | { kind: "text"; text: string; bold?: boolean; italic?: boolean }
  | { kind: "code"; text: string }
  | { kind: "link"; href: string; children: ReadmeInline[] }
  | { kind: "image"; src: string; alt: string };

export type ReadmeBlock =
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: ReadmeInline[] }
  | { kind: "paragraph"; inlines: ReadmeInline[] }
  | { kind: "list"; ordered: boolean; items: ReadmeInline[][] }
  | { kind: "code"; text: string };

/** The URL when it is an absolute http(s) URL, else undefined (javascript:, data:, relative, …). */
export function safeUrl(url: string): string | undefined {
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}

// One alternative per construct, tried left to right at each position. A linked image (the usual
// README badge) comes first: its label contains `]`, which the plain link pattern does not allow.
const INLINE =
  /\[!\[([^\]]*)\]\(([^)\s]+)\)\]\(([^)\s]+)\)|`([^`]+)`|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|(^|[^*])\*([^*]+)\*/g;

function image(alt: string, url: string): ReadmeInline {
  const src = safeUrl(url);
  return src ? { kind: "image", src, alt } : { kind: "text", text: alt };
}

/** Splits one line (or a joined paragraph) into inline runs: code, images, links, bold, italic. */
export function parseInline(text: string): ReadmeInline[] {
  const out: ReadmeInline[] = [];
  const pushText = (value: string, style?: { bold?: boolean; italic?: boolean }): void => {
    if (value === "") {
      return;
    }
    const previous = out[out.length - 1];
    // Plain text next to plain text is one run (the character before `*italic*` is matched with it).
    if (!style && previous?.kind === "text" && !previous.bold && !previous.italic) {
      previous.text += value;
      return;
    }
    out.push({ kind: "text", text: value, ...style });
  };
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index;
    const [whole, badgeAlt, badgeSrc, badgeHref, code, imgAlt, imgSrc, linkText, linkHref, bold, italicLead, italic] = m;
    pushText(text.slice(last, start));
    last = start + whole.length;
    if (badgeSrc !== undefined) {
      const badge = image(badgeAlt, badgeSrc);
      const href = safeUrl(badgeHref);
      out.push(href ? { kind: "link", href, children: [badge] } : badge);
    } else if (code !== undefined) {
      out.push({ kind: "code", text: code });
    } else if (imgSrc !== undefined) {
      out.push(image(imgAlt, imgSrc));
    } else if (linkHref !== undefined) {
      const href = safeUrl(linkHref);
      if (href) {
        out.push({ kind: "link", href, children: [{ kind: "text", text: linkText }] });
      } else {
        pushText(linkText);
      }
    } else if (bold !== undefined) {
      pushText(bold, { bold: true });
    } else if (italic !== undefined) {
      pushText(italicLead);
      pushText(italic, { italic: true });
    }
  }
  pushText(text.slice(last));
  return out;
}

/**
 * Parses a Markdown subset: ATX headings (`#`..`######`), fenced code blocks (``` ```), unordered
 * (`-`/`*`) and ordered (`1.`) lists, and paragraphs, plus the inline constructs of `parseInline`.
 * Everything else stays paragraph text.
 */
export function parseMarkdown(markdown: string): ReadmeBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReadmeBlock[] = [];

  let code: string[] | undefined;
  let list: Extract<ReadmeBlock, { kind: "list" }> | undefined;
  let paragraph: string[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", inlines: parseInline(paragraph.join(" ")) });
      paragraph = [];
    }
  };
  const closeList = (): void => {
    list = undefined;
  };

  for (const line of lines) {
    if (/^```/.test(line)) {
      if (code) {
        blocks.push({ kind: "code", text: code.join("\n") });
        code = undefined;
      } else {
        flushParagraph();
        closeList();
        code = [];
      }
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ kind: "heading", level, inlines: parseInline(heading[2].trim()) });
      continue;
    }

    const unordered = /^\s*[-*]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+\.\s+(.*)$/.exec(line);
    const item = unordered ?? ordered;
    if (item) {
      flushParagraph();
      if (!list || list.ordered !== !unordered) {
        list = { kind: "list", ordered: !unordered, items: [] };
        blocks.push(list);
      }
      list.items.push(parseInline(item[1]));
      continue;
    }

    if (line.trim() === "") {
      flushParagraph();
      closeList();
      continue;
    }

    closeList();
    paragraph.push(line.trim());
  }

  if (code) {
    blocks.push({ kind: "code", text: code.join("\n") });
  }
  flushParagraph();
  return blocks;
}
