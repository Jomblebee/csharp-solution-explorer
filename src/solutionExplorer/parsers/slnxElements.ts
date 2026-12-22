import { escapeXmlText, unescapeXmlText } from "./csprojPropertyScanner.js";

// Both run in linear time on any text: a name is matched only as a whole, and no "<", which XML does
// not allow there, is read past, so an unclosed tag or quote ends at the next tag.
/** A comment, or a tag with its "/", name and attributes. A ">" in a quoted value does not end the tag. */
const COMMENT_OR_TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([\w:.-]+)(?![\w:.-])((?:"[^"<]*"|'[^'<]*'|[^"'<>])*)>/g;
const ATTRIBUTE = /(?<![\w:.-])([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g;

/** A tag of a .slnx text, with its range from "<" to after ">". */
export interface SlnxTag {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  start: number;
  end: number;
  attributes: string;
}

/** An attribute's unescaped value, and the range of the value between its quotes. */
export interface SlnxAttribute {
  value: string;
  start: number;
  end: number;
}

/** All tags of the text in order, without those inside comments. */
export function slnxTags(text: string): SlnxTag[] {
  const tags: SlnxTag[] = [];
  for (const { 0: tag, 1: slash, 2: name, 3: attributes, index } of text.matchAll(COMMENT_OR_TAG)) {
    if (name !== undefined) {
      const closing = slash === "/";
      tags.push({ name, closing, selfClosing: !closing && attributes.endsWith("/"), start: index, end: index + tag.length, attributes });
    }
  }
  return tags;
}

/** The attribute with this name (case-insensitive). */
export function slnxAttribute(tag: SlnxTag, name: string): SlnxAttribute | undefined {
  for (const match of tag.attributes.matchAll(ATTRIBUTE)) {
    if (match[1].toLowerCase() === name.toLowerCase()) {
      const attributesStart = tag.end - 1 - tag.attributes.length;
      const end = attributesStart + match.index + match[0].length - 1;
      const raw = match[2].slice(1, -1);
      return { value: unescapeXmlText(raw), start: end - raw.length, end };
    }
  }
  return undefined;
}

export function escapeSlnxAttribute(value: string): string {
  return escapeXmlText(value).replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** The path a folder's `Name` stands for: "/src/core/" is "src/core". */
export function stripFolderSlashes(name: string): string {
  return name.replace(/^\/|\/$/g, "");
}

/** Joins folder paths, either of which can be empty (the solution root). */
export function joinFolderPath(parent: string, name: string): string {
  return parent && name ? `${parent}/${name}` : parent || name;
}
