const PATH_ATTR_PATTERN = /Path="([^"]*)"/i;
const NAME_ATTR_PATTERN = /Name="([^"]*)"/i;
const FOLDER_OPEN_TAG = /<Folder\b[^>]*>/gi;
/** A comment, or a tag with its "/", name and attributes. A ">" in a quoted value does not end the tag. */
const COMMENT_OR_TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;

function leadingIndent(line: string): string {
  return /^(\s*)/.exec(line)?.[1] ?? "";
}

/** Net change in folder nesting depth contributed by a line, counting every tag it contains.
 * Self-closing folders and inline open/close pairs net to zero. */
function netFolderDepth(line: string): number {
  let opens = 0;
  for (const match of line.matchAll(FOLDER_OPEN_TAG)) {
    if (!match[0].replace(/\s+/g, "").endsWith("/>")) {
      opens++;
    }
  }
  const closes = (line.match(/<\/Folder>/gi) ?? []).length;
  return opens - closes;
}

/** Finds the line index of the (non-self-closing) `<Folder>` open tag whose Name is `/name/`. */
function findFolderOpenLine(lines: string[], normalizedName: string): number {
  return lines.findIndex((line) => {
    for (const match of line.matchAll(FOLDER_OPEN_TAG)) {
      if (match[0].replace(/\s+/g, "").endsWith("/>")) {
        continue;
      }
      if (NAME_ATTR_PATTERN.exec(match[0])?.[1].toLowerCase() === normalizedName) {
        return true;
      }
    }
    return false;
  });
}

/**
 * Inserts a new (empty) solution folder into a .slnx file. Empty folders are written as an
 * open/close pair (`<Folder Name="/x/"></Folder>`) rather than self-closing, since the parser
 * only treats non-self-closing folders as nodes. When `parentFolderName` is given, the folder is
 * nested inside that parent (matched by its `/Name/`); an inline-empty parent is expanded across
 * lines to receive the child. Otherwise the folder is added at the solution root, before
 * `</Solution>`. Preserves original line endings. No-op if the insertion point cannot be located.
 */
export function addSlnxFolderEntry(slnxText: string, folderName: string, parentFolderName?: string): string {
  const newline = slnxText.includes("\r\n") ? "\r\n" : "\n";
  const lines = slnxText.split(/\r\n|\n/);
  const folderLine = (indent: string) => `${indent}<Folder Name="/${folderName}/"></Folder>`;

  if (!parentFolderName) {
    const closeIdx = lines.findIndex((line) => line.includes("</Solution>"));
    if (closeIdx === -1) {
      return slnxText;
    }
    lines.splice(closeIdx, 0, folderLine(`${leadingIndent(lines[closeIdx])}  `));
    return lines.join(newline);
  }

  const parentIdx = findFolderOpenLine(lines, `/${parentFolderName}/`.toLowerCase());
  if (parentIdx === -1) {
    return slnxText;
  }

  const parentIndent = leadingIndent(lines[parentIdx]);
  let depth = 0;
  for (let i = parentIdx; i < lines.length; i++) {
    depth += netFolderDepth(lines[i]);
    if (depth !== 0) {
      continue;
    }
    if (i === parentIdx) {
      // Inline-empty parent (`<Folder Name="/x/"></Folder>`): expand it to hold the child.
      const parentLine = lines[parentIdx];
      const openTag = parentLine.slice(0, parentLine.indexOf(">") + 1);
      lines.splice(parentIdx, 1, openTag, folderLine(`${parentIndent}  `), `${parentIndent}</Folder>`);
    } else {
      lines.splice(i, 0, folderLine(`${parentIndent}  `));
    }
    return lines.join(newline);
  }

  return slnxText;
}

/**
 * Inserts a new `<Project Path="..." />` element into a .slnx file. When `parentFolderName` is given
 * the project is nested inside that solution folder (matched by its `/Name/`); an inline-empty parent
 * is expanded across lines to receive the child. Otherwise the project is added at the solution root,
 * before `</Solution>`. Preserves original line endings. No-op if the insertion point cannot be located.
 */
export function addSlnxProjectEntry(slnxText: string, projectPath: string, parentFolderName?: string): string {
  const newline = slnxText.includes("\r\n") ? "\r\n" : "\n";
  return insertProjectLines(slnxText, [`<Project Path="${projectPath}" />${newline}`], "", parentFolderName);
}

/** Inserts a project's lines (with their line endings, indented by `fromIndent`), see `addSlnxProjectEntry`. */
function insertProjectLines(
  slnxText: string,
  block: string[],
  fromIndent: string,
  parentFolderName: string | undefined,
): string {
  const newline = slnxText.includes("\r\n") ? "\r\n" : "\n";
  // Every line keeps its own ending, so a file with mixed line endings stays as it is.
  const lines = slnxText.split(/(?<=\n)/);
  const projectLines = (indent: string) => reindentBlock(block, fromIndent, indent);

  if (!parentFolderName) {
    const closeIdx = lines.findIndex((line) => line.includes("</Solution>"));
    if (closeIdx === -1) {
      return slnxText;
    }
    lines.splice(closeIdx, 0, ...projectLines(`${leadingIndent(lines[closeIdx])}  `));
    return lines.join("");
  }

  const parentIdx = findFolderOpenLine(lines, `/${parentFolderName}/`.toLowerCase());
  if (parentIdx === -1) {
    return slnxText;
  }

  const parentIndent = leadingIndent(lines[parentIdx]);
  let depth = 0;
  for (let i = parentIdx; i < lines.length; i++) {
    depth += netFolderDepth(lines[i]);
    if (depth !== 0) {
      continue;
    }
    if (i === parentIdx) {
      // Inline-empty parent (`<Folder Name="/x/"></Folder>`): expand it to hold the child.
      const parentLine = lines[parentIdx];
      const openTag = parentLine.slice(0, parentLine.indexOf(">") + 1);
      const ending = /\r?\n$/.exec(parentLine)?.[0] ?? "";
      lines.splice(parentIdx, 1, openTag + newline, ...projectLines(`${parentIndent}  `), `${parentIndent}</Folder>${ending}`);
    } else {
      lines.splice(i, 0, ...projectLines(`${parentIndent}  `));
    }
    return lines.join("");
  }

  return slnxText;
}

/** The elements that name a project by its path, and the attribute that holds the path. */
const PATH_ATTRIBUTE = { Project: "Path", BuildDependency: "Project" };
type ProjectPathElement = keyof typeof PATH_ATTRIBUTE;

/** The range of the first such element with this project path, from "<" to after its last ">". */
function findElement(
  slnxText: string,
  elementName: ProjectPathElement,
  projectPath: string,
): { start: number; end: number } | undefined {
  const pathPattern = new RegExp(`\\s${PATH_ATTRIBUTE[elementName]}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const normalizedTarget = projectPath.replace(/\\/g, "/").toLowerCase();
  let start: number | undefined;
  for (const match of slnxText.matchAll(COMMENT_OR_TAG)) {
    const [tag, closing, name, attributes] = match;
    if (name !== elementName) {
      continue;
    }
    const end = match.index + tag.length;
    if (start !== undefined) {
      // These elements do not nest: anything but the closing tag means the element is never closed.
      return closing ? { start, end } : undefined;
    }
    const path = pathPattern.exec(attributes);
    if (closing || (path?.[1] ?? path?.[2])?.replace(/\\/g, "/").toLowerCase() !== normalizedTarget) {
      continue;
    }
    if (attributes.endsWith("/")) {
      return { start: match.index, end };
    }
    start = match.index;
  }
  return undefined;
}

/** Removes these elements completely, children included, with their lines when nothing else is on them. */
function removeElements(slnxText: string, elementName: ProjectPathElement, projectPath: string): string {
  let text = slnxText;
  for (;;) {
    const found = findElement(text, elementName, projectPath);
    if (!found) {
      return text;
    }
    let { start, end } = found;
    const indent = /(?<=^|\n)[ \t]*$/.exec(text.slice(0, start));
    const lineEnd = /^[ \t]*\r?\n/.exec(text.slice(end));
    if (indent && lineEnd) {
      start = indent.index;
      end += lineEnd[0].length;
    }
    text = text.slice(0, start) + text.slice(end);
  }
}

/**
 * Removes the complete `<Project Path="...">` element whose Path matches projectPath
 * (case-insensitive) and, like `dotnet sln remove`, the `<BuildDependency>` elements of other projects
 * that point to it: `dotnet` does not load a solution with a dependency on a missing project. All other
 * text, line endings included, stays as it is. No-op if the path is not found or the element is never closed.
 */
export function removeSlnxProjectEntry(slnxText: string, projectPath: string): string {
  const withoutProject = removeElements(slnxText, "Project", projectPath);
  return withoutProject === slnxText ? slnxText : removeElements(withoutProject, "BuildDependency", projectPath);
}

/**
 * Moves a project (by its `Path`) with its attributes and child elements into the given target
 * solution folder, or to the solution root when `targetFolderName` is `null`. Preserves original
 * line endings. No-op if the project or the target cannot be located.
 */
export function moveSlnxProject(slnxText: string, projectPath: string, targetFolderName: string | null): string {
  const found = findElement(slnxText, "Project", projectPath);
  if (!found) {
    return slnxText;
  }
  const lineStart = slnxText.lastIndexOf("\n", found.start - 1) + 1;
  const indent = /^[ \t]*/.exec(slnxText.slice(lineStart, found.start))![0];
  const ending = /^[ \t]*(\r?\n)/.exec(slnxText.slice(found.end))?.[1] ?? (slnxText.includes("\r\n") ? "\r\n" : "\n");
  const block = `${indent}${slnxText.slice(found.start, found.end)}${ending}`.split(/(?<=\n)/);

  const withoutProject = removeElements(slnxText, "Project", projectPath);
  const moved = insertProjectLines(withoutProject, block, indent, targetFolderName ?? undefined);
  return moved === withoutProject ? slnxText : moved;
}

/**
 * Moves a solution folder (by name) — together with its entire `<Folder>...</Folder>` subtree —
 * into the given target solution folder, or to the solution root when `targetFolderName` is `null`.
 * `descendantNames` are the names of the folder's descendant solution folders, used to reject moves
 * that would create a cycle (target is the folder itself or one of its descendants). Preserves
 * original line endings. No-op if the folder or the target insertion point cannot be located.
 */
export function moveSlnxFolder(
  slnxText: string,
  folderName: string,
  descendantNames: Set<string>,
  targetFolderName: string | null,
): string {
  if (targetFolderName !== null && (targetFolderName === folderName || descendantNames.has(targetFolderName))) {
    throw new Error("Cannot move a solution folder into itself or one of its descendants.");
  }

  const newline = slnxText.includes("\r\n") ? "\r\n" : "\n";
  const lines = slnxText.split(/\r\n|\n/);

  const startIdx = findFolderOpenLine(lines, `/${folderName}/`.toLowerCase());
  if (startIdx === -1) {
    return slnxText;
  }

  // Determine the block's extent: the line where folder depth returns to 0 is the matching close.
  let depth = 0;
  let endIdx = -1;
  for (let i = startIdx; i < lines.length; i++) {
    depth += netFolderDepth(lines[i]);
    if (depth === 0) {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) {
    return slnxText;
  }

  const block = lines.slice(startIdx, endIdx + 1);
  const remaining = [...lines.slice(0, startIdx), ...lines.slice(endIdx + 1)];

  const insert = (insertIdx: number, targetIndent: string): string => {
    const blockIndent = leadingIndent(block[0]);
    const reindented = reindentBlock(block, blockIndent, targetIndent);
    remaining.splice(insertIdx, 0, ...reindented);
    return remaining.join(newline);
  };

  if (!targetFolderName) {
    const closeIdx = remaining.findIndex((line) => line.includes("</Solution>"));
    if (closeIdx === -1) {
      return slnxText;
    }
    return insert(closeIdx, `${leadingIndent(remaining[closeIdx])}  `);
  }

  const parentIdx = findFolderOpenLine(remaining, `/${targetFolderName}/`.toLowerCase());
  if (parentIdx === -1) {
    return slnxText;
  }

  const parentIndent = leadingIndent(remaining[parentIdx]);
  let parentDepth = 0;
  for (let i = parentIdx; i < remaining.length; i++) {
    parentDepth += netFolderDepth(remaining[i]);
    if (parentDepth !== 0) {
      continue;
    }
    if (i === parentIdx) {
      // Inline-empty parent (`<Folder Name="/x/"></Folder>`): expand it to hold the moved subtree.
      const parentLine = remaining[parentIdx];
      const openTag = parentLine.slice(0, parentLine.indexOf(">") + 1);
      const reindented = reindentBlock(block, leadingIndent(block[0]), `${parentIndent}  `);
      remaining.splice(parentIdx, 1, openTag, ...reindented, `${parentIndent}</Folder>`);
      return remaining.join(newline);
    }
    return insert(i, `${parentIndent}  `);
  }

  return slnxText;
}

/** Shifts every line of `block` by the difference between `fromIndent` and `toIndent`. */
function reindentBlock(block: string[], fromIndent: string, toIndent: string): string[] {
  if (fromIndent === toIndent) {
    return block;
  }
  return block.map((line) => {
    if (line.startsWith(fromIndent)) {
      return toIndent + line.slice(fromIndent.length);
    }
    return line;
  });
}

/**
 * Removes the entire `<Folder>...</Folder>` block (including all nested content) whose
 * Name attribute matches `/${folderName}/` (case-insensitive). Preserves original line
 * endings. No-op if the folder is not found or the XML is malformed.
 */
export function removeSlnxFolderEntry(slnxText: string, folderName: string): string {
  const newline = slnxText.includes("\r\n") ? "\r\n" : "\n";
  const lines = slnxText.split(/\r\n|\n/);

  const startIdx = findFolderOpenLine(lines, `/${folderName}/`.toLowerCase());
  if (startIdx === -1) {
    return slnxText;
  }

  let depth = 0;
  let endIdx = -1;
  for (let i = startIdx; i < lines.length; i++) {
    depth += netFolderDepth(lines[i]);
    if (depth === 0) {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) {
    return slnxText;
  }

  return [...lines.slice(0, startIdx), ...lines.slice(endIdx + 1)].join(newline);
}

/**
 * Renames a solution folder by updating its `Name` attribute from `/${oldFolderName}/`
 * to `/${newFolderName}/` (case-insensitive match). Preserves indentation and original
 * line endings. No-op if the folder is not found.
 */
export function renameSlnxFolderEntry(slnxText: string, oldFolderName: string, newFolderName: string): string {
  const newline = slnxText.includes("\r\n") ? "\r\n" : "\n";
  const lines = slnxText.split(/\r\n|\n/);
  const normalizedOld = `/${oldFolderName}/`.toLowerCase();

  const result = lines.map((line) => {
    if (!line.includes("<Folder")) {
      return line;
    }
    const match = NAME_ATTR_PATTERN.exec(line);
    if (!match) {
      return line;
    }
    if (match[1].toLowerCase() !== normalizedOld) {
      return line;
    }
    return line.replace(NAME_ATTR_PATTERN, `Name="/${newFolderName}/"`);
  });

  return result.join(newline);
}

/**
 * Updates the Path attribute of the <Project> element matching oldPath to newPath.
 * Preserves indentation, other attributes, and original line endings.
 */
export function renameSlnxProjectEntry(slnxText: string, oldPath: string, newPath: string): string {
  const newline = slnxText.includes("\r\n") ? "\r\n" : "\n";
  const lines = slnxText.split(/\r\n|\n/);
  const normalizedOld = oldPath.replace(/\\/g, "/").toLowerCase();

  const result = lines.map((line) => {
    if (!line.includes("<Project")) {return line;}
    const match = PATH_ATTR_PATTERN.exec(line);
    if (!match) {return line;}
    if (match[1].replace(/\\/g, "/").toLowerCase() !== normalizedOld) {return line;}
    return line.replace(PATH_ATTR_PATTERN, `Path="${newPath}"`);
  });

  return result.join(newline);
}
