/**
 * Text-based editing of a project file's `<ProjectReference>` items, mirroring the line-oriented,
 * line-ending-preserving approach of slnWriter/slnxWriter (no XML DOM). Paths are written in the
 * Windows-style backslash form Visual Studio and the samples use; removal matches slash-insensitively.
 *
 * Line-model helpers are shared with csprojPropertyWriter via xmlTextLines.
 */

import * as path from "node:path";
import { unescapeXmlText } from "./csprojPropertyScanner.js";
import { applyEdits, buildXmlTextModel, detectNewline, leadingIndent, type TextRange } from "./xmlTextLines.js";

const PROJECT_REFERENCE_LINE_PATTERN = /^\s*<ProjectReference\b[^>]*\/?>/i;
const INCLUDE_ATTR_PATTERN = /Include\s*=\s*"([^"]*)"/i;
const ITEM_GROUP_OPEN_PATTERN = /^\s*<ItemGroup\b[^>]*>\s*$/i;

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").toLowerCase();
}

function projectReferenceLine(indent: string, includePath: string): string {
  return `${indent}<ProjectReference Include="${includePath}" />`;
}

/**
 * Adds a `<ProjectReference Include="includePath" />` element. When the project already has a
 * ProjectReference, the new one is appended next to it (sharing its indentation and ItemGroup);
 * otherwise a fresh `<ItemGroup>` is inserted just before `</Project>`.
 */
export function addProjectReference(csprojText: string, includePath: string): string {
  const newline = detectNewline(csprojText);
  const lines = csprojText.split(/\r\n|\n/);

  let lastRefIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    if (PROJECT_REFERENCE_LINE_PATTERN.test(lines[i])) {
      lastRefIndex = i;
    }
  }

  if (lastRefIndex !== -1) {
    lines.splice(lastRefIndex + 1, 0, projectReferenceLine(leadingIndent(lines[lastRefIndex]), includePath));
    return lines.join(newline);
  }

  const closeIndex = lines.findIndex((line) => line.includes("</Project>"));
  if (closeIndex === -1) {
    return csprojText;
  }
  const indent = `${leadingIndent(lines[closeIndex])}  `;
  lines.splice(
    closeIndex,
    0,
    `${indent}<ItemGroup>`,
    projectReferenceLine(`${indent}  `, includePath),
    `${indent}</ItemGroup>`,
  );
  return lines.join(newline);
}

/**
 * Removes the `<ProjectReference>` whose `Include` resolves to `includePath` (compared
 * slash-insensitively and case-insensitively), then drops any `<ItemGroup>` left empty by it.
 */
export function removeProjectReference(csprojText: string, includePath: string): string {
  const newline = detectNewline(csprojText);
  const lines = csprojText.split(/\r\n|\n/);
  const target = normalizePath(includePath);

  const kept = lines.filter((line) => {
    if (!PROJECT_REFERENCE_LINE_PATTERN.test(line)) {
      return true;
    }
    const include = INCLUDE_ATTR_PATTERN.exec(line)?.[1];
    return !include || normalizePath(include) !== target;
  });

  return removeEmptyItemGroups(kept, newline);
}

/** Drops `<ItemGroup>…</ItemGroup>` pairs whose body is now only whitespace. */
function removeEmptyItemGroups(lines: string[], newline: string): string {
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (ITEM_GROUP_OPEN_PATTERN.test(lines[i])) {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === "") {
        j++;
      }
      if (j < lines.length && lines[j].trim() === "</ItemGroup>") {
        i = j; // Skip the open line, the blank lines, and the close line.
        continue;
      }
    }
    result.push(lines[i]);
  }
  return result.join(newline);
}

const PROJECT_REFERENCE_TAG = /<ProjectReference(?=[\s/>])(?:"[^"<]*"|'[^'<]*'|[^"'<>])*>/gi;
const PROJECT_PATHS_ATTR = /(\s(?:Include|Update|Remove|Exclude)\s*=\s*["'])((?<=")[^"]*|(?<=')[^']*)/gi;

/** A file or folder that gets a new name in the same folder. */
export interface PathRename {
  /** Its absolute path before all renames. */
  from: string;
  toName: string;
}

/**
 * Puts the new names into the `<ProjectReference>` paths that lead to or through a renamed file or
 * folder. `projectDir` is the project's folder before the renames. Only the names change: slashes and
 * the rest of the path stay as written. Paths that depend on MSBuild (properties, items, wildcards)
 * and absolute paths stay as they are.
 */
export function renameInProjectReferences(
  csprojText: string,
  projectDir: string,
  renames: readonly PathRename[],
  ignoreCase: boolean,
): string {
  const edits: { range: TextRange; replacement: string }[] = [];
  for (const tag of buildXmlTextModel(csprojText).masked.matchAll(PROJECT_REFERENCE_TAG)) {
    for (const attribute of tag[0].matchAll(PROJECT_PATHS_ATTR)) {
      const start = tag.index + attribute.index + attribute[1].length;
      // A list is separated by ";", which also ends an XML entity such as "&amp;".
      const replacement = attribute[2].replace(/(?:&#?\w+;|[^;])+/g, (item) =>
        renameInPath(item, projectDir, renames, ignoreCase),
      );
      edits.push({ range: { start, end: start + attribute[2].length }, replacement });
    }
  }
  return applyEdits(csprojText, edits);
}

function renameInPath(item: string, projectDir: string, renames: readonly PathRename[], ignoreCase: boolean): string {
  const written = item.trim();
  if (/[$@%]\(|[*?]/.test(written) || path.win32.isAbsolute(written)) {
    return item;
  }
  const comparable = (file: string): string => (ignoreCase ? file.toLowerCase() : file);
  let current = projectDir;
  const renamed = written.replace(/[^\\/]+/g, (segment) => {
    const name = unescapeXmlText(segment).replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    current = path.join(current, name);
    if (name === "." || name === "..") {
      return segment;
    }
    return renames.find((rename) => comparable(rename.from) === comparable(current))?.toName ?? segment;
  });
  return item.replace(written, () => renamed);
}
