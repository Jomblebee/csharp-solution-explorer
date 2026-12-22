import {
  escapeSlnxAttribute,
  joinFolderPath,
  slnxAttribute,
  slnxTags,
  stripFolderSlashes,
  type SlnxAttribute,
} from "./slnxElements.js";
import { applyEdits, detectNewline, leadingIndent, type TextRange } from "./xmlTextLines.js";

// Solution folders are identified by their full path without the outer slashes ("src/core"), compared
// like `dotnet` does, ignoring case. A .slnx has a flat list of folders and the nesting is in their names.

/** `<Solution>` (its path is empty) or a `<Folder>`, from "<" to after its last ">". */
interface Container extends TextRange {
  path: string;
  name: SlnxAttribute | undefined;
  /** Where the content starts and ends. Both are `end` when the element is self-closing. */
  contentStart: number;
  contentEnd: number;
  parent: Container | undefined;
}

/** An element cut out of the text: its complete lines, and the indentation of the first one. */
interface Block {
  text: string;
  indent: string;
}

/** The solution element and its folders in order. Nothing when an element is never closed. */
function scanContainers(slnxText: string): { solution?: Container; folders: Container[] } {
  const containers: Container[] = [];
  const open: Container[] = [];
  for (const tag of slnxTags(slnxText)) {
    if (tag.name !== "Folder" && tag.name !== "Solution") {
      continue;
    }
    if (tag.closing) {
      const closed = open.pop();
      if (closed) {
        closed.contentEnd = tag.start;
        closed.end = tag.end;
      }
      continue;
    }
    const parent = open.at(-1);
    const name = tag.name === "Folder" ? slnxAttribute(tag, "Name") : undefined;
    const path = joinFolderPath(parent?.path ?? "", stripFolderSlashes(name?.value ?? ""));
    const container = { path, name, start: tag.start, contentStart: tag.end, contentEnd: tag.end, end: tag.end, parent };
    containers.push(container);
    if (!tag.selfClosing) {
      open.push(container);
    }
  }
  const [solution, ...folders] = containers;
  return open.length > 0 ? { folders: [] } : { solution, folders };
}

function isSameFolder(path: string, other: string): boolean {
  return path.toLowerCase() === other.toLowerCase();
}

function isInFolder(path: string, folder: string): boolean {
  return `${path}/`.toLowerCase().startsWith(`${folder}/`.toLowerCase());
}

/** True for a folder that has no element of its own too, when a folder below it has one. */
function hasFolder(slnxText: string, path: string): boolean {
  return scanContainers(slnxText).folders.some((folder) => isInFolder(folder.path, path));
}

/** `dotnet` does not load a solution with the same folder twice. */
function folderExists(path: string): Error {
  return new Error(`The solution already has a folder '${path}'.`);
}

function folderElement(path: string): string {
  return `<Folder Name="/${escapeSlnxAttribute(path)}/"></Folder>`;
}

/** The indentation of the line that contains `offset`. */
function indentAt(slnxText: string, offset: number): string {
  return leadingIndent(slnxText.slice(slnxText.lastIndexOf("\n", offset - 1) + 1));
}

/** The block with another indentation. Every line keeps its own ending. */
function reindent(block: Block, indent: string): string {
  return block.text
    .split(/(?<=\n)/)
    .map((line) => (line.startsWith(block.indent) ? indent + line.slice(block.indent.length) : line))
    .join("");
}

/** The element in this range as a block, for inserting it somewhere else. */
function blockAt(slnxText: string, { start, end }: TextRange): Block {
  const indent = indentAt(slnxText, start);
  const ending = /^[ \t]*(\r?\n)/.exec(slnxText.slice(end))?.[1] ?? detectNewline(slnxText);
  return { text: indent + slnxText.slice(start, end) + ending, indent };
}

/** Removes the range, with its lines when nothing else is on them. */
function removeRange(slnxText: string, { start, end }: TextRange): string {
  const indent = /(?<=^|\n)[ \t]*$/.exec(slnxText.slice(0, start));
  const lineEnd = /^[ \t]*\r?\n/.exec(slnxText.slice(end));
  return indent && lineEnd
    ? slnxText.slice(0, indent.index) + slnxText.slice(end + lineEnd[0].length)
    : slnxText.slice(0, start) + slnxText.slice(end);
}

/** Inserts the block as the last child of the element, which gets lines of its own when it has none. */
function insertInto(slnxText: string, container: Container, block: Block): string {
  const newline = detectNewline(slnxText);
  const indent = indentAt(slnxText, container.start);
  const childIndent = indent + (/\n([ \t]+)</.exec(slnxText)?.[1] ?? "  ");
  const children = reindent(block, childIndent);

  const lineStart = slnxText.lastIndexOf("\n", container.contentEnd - 1) + 1;
  if (lineStart > container.contentStart && slnxText.slice(lineStart, container.contentEnd).trim() === "") {
    return slnxText.slice(0, lineStart) + children + slnxText.slice(lineStart);
  }

  let openTag = slnxText.slice(container.start, container.contentStart);
  let closeTag = slnxText.slice(container.contentEnd, container.end);
  if (!closeTag) {
    openTag = openTag.replace(/(?<!\s)\s*\/>$/, ">");
    closeTag = container.parent ? "</Folder>" : "</Solution>";
  }
  let content = slnxText.slice(container.contentStart, container.contentEnd).trimEnd();
  if (content && !content.includes("\n")) {
    content = newline + childIndent + content.trim();
  }
  return slnxText.slice(0, container.start) + openTag + content + newline + children + indent + closeTag + slnxText.slice(container.end);
}

/** Inserts the block on the lines after the element. */
function insertAfter(slnxText: string, element: Container, block: Block): string {
  const lines = reindent(block, indentAt(slnxText, element.start));
  // A comment behind the element stays with it.
  const lineEnd = /^(?:[ \t]|<!--(?:(?!-->).)*-->)*\r?\n/.exec(slnxText.slice(element.end));
  const at = element.end + (lineEnd?.[0].length ?? 0);
  return slnxText.slice(0, at) + (lineEnd ? lines : detectNewline(slnxText) + lines.trimEnd()) + slnxText.slice(at);
}

/**
 * Rewrites folders nested as XML elements, which earlier versions of this extension wrote, as the flat
 * list `dotnet` reads. It ignores the nested ones, so their projects were missing from the solution.
 * A text without such folders stays as it is.
 */
function flattenFolders(slnxText: string): string {
  let text = slnxText;
  for (;;) {
    // From the last to the first, so that they end up behind their parent in the same order.
    const nested = scanContainers(text).folders.filter((folder) => folder.parent?.parent && !folder.parent.parent.parent).at(-1);
    if (!nested?.parent) {
      return text;
    }
    text = moveBehindParent(text, nested, nested.parent.start);
  }
}

function moveBehindParent(slnxText: string, nested: Container, parentStart: number): string {
  const rest = removeRange(slnxText, nested);
  let { text, indent } = blockAt(slnxText, nested);
  // A project can be there a second time, added again because `dotnet` did not see the nested one.
  for (const tag of slnxTags(text)) {
    const path = tag.name === "Project" ? slnxAttribute(tag, "Path")?.value : undefined;
    if (path !== undefined && findElement(rest, "Project", path)) {
      text = removeElements(text, "Project", path);
    }
  }

  const { folders } = scanContainers(rest);
  const same = folders.find((folder) => !folder.parent?.parent && isSameFolder(folder.path, nested.path));
  const [element] = scanContainers(`<Solution>${text}</Solution>`).folders;
  const offset = "<Solution>".length;
  if (same) {
    const content = text.slice(element.contentStart - offset, element.contentEnd - offset).replace(/^[ \t]*\r?\n/, "").trimEnd();
    return content ? insertInto(rest, same, { text: content + detectNewline(rest), indent: leadingIndent(content) }) : rest;
  }
  // Without a name the path is the parent's, which is handled above.
  const { start, end } = element.name!;
  text = `${text.slice(0, start - offset)}/${escapeSlnxAttribute(nested.path)}/${text.slice(end - offset)}`;
  return insertAfter(rest, folders.find((folder) => folder.start === parentStart)!, { text, indent });
}

/**
 * Adds an empty solution folder below `parentPath`, or at the solution root. Throws when it exists.
 * No-op if the parent is not found.
 */
export function addSlnxFolderEntry(slnxText: string, folderName: string, parentPath = ""): string {
  const text = flattenFolders(slnxText);
  const { solution, folders } = scanContainers(text);
  if (!solution || (parentPath && !hasFolder(text, parentPath))) {
    return slnxText;
  }
  const path = joinFolderPath(parentPath, folderName);
  // A folder that exists only in the paths of its subfolders can still get an element.
  if (folders.some((folder) => isSameFolder(folder.path, path))) {
    throw folderExists(path);
  }
  return insertInto(text, solution, { text: folderElement(path) + detectNewline(text), indent: "" });
}

/**
 * Adds a `<Project Path="..." />` element to the solution folder `parentPath`, or to the solution root.
 * No-op if the folder is not found.
 */
export function addSlnxProjectEntry(slnxText: string, projectPath: string, parentPath?: string): string {
  const text = `<Project Path="${escapeSlnxAttribute(projectPath)}" />${detectNewline(slnxText)}`;
  return insertProject(slnxText, { text, indent: "" }, parentPath);
}

function insertProject(slnxText: string, project: Block, parentPath: string | undefined): string {
  const text = parentPath ? flattenFolders(slnxText) : slnxText;
  const { solution, folders } = scanContainers(text);
  const parent = parentPath ? folders.find((folder) => isSameFolder(folder.path, parentPath)) : solution;
  if (parent) {
    return insertInto(text, parent, project);
  }
  if (!solution || !parentPath || !hasFolder(text, parentPath)) {
    return slnxText;
  }
  // The folder exists only in the paths of its subfolders, and needs an element to hold the project.
  const folder = { text: folderElement(parentPath) + detectNewline(text), indent: "" };
  return insertProject(insertInto(text, solution, folder), project, parentPath);
}

/** The elements that name a project by its path, and the attribute that holds the path. */
const PATH_ATTRIBUTE = { Project: "Path", BuildDependency: "Project" };
type ProjectPathElement = keyof typeof PATH_ATTRIBUTE;

function isSameProject(path: string | undefined, other: string): boolean {
  return path?.replace(/\\/g, "/").toLowerCase() === other.replace(/\\/g, "/").toLowerCase();
}

/** The range of the first such element with this project path, from "<" to after its last ">". */
function findElement(slnxText: string, elementName: ProjectPathElement, projectPath: string): TextRange | undefined {
  let start: number | undefined;
  for (const tag of slnxTags(slnxText)) {
    if (tag.name !== elementName) {
      continue;
    }
    if (start !== undefined) {
      // These elements do not nest: anything but the closing tag means the element is never closed.
      return tag.closing ? { start, end: tag.end } : undefined;
    }
    if (tag.closing || !isSameProject(slnxAttribute(tag, PATH_ATTRIBUTE[elementName])?.value, projectPath)) {
      continue;
    }
    if (tag.selfClosing) {
      return { start: tag.start, end: tag.end };
    }
    start = tag.start;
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
    text = removeRange(text, found);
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
 * Moves a project (by its `Path`) with its attributes and child elements into the solution folder
 * `targetPath`, or to the solution root when it is `null`. No-op if the project or the target is not found.
 */
export function moveSlnxProject(slnxText: string, projectPath: string, targetPath: string | null): string {
  const found = findElement(slnxText, "Project", projectPath);
  if (!found) {
    return slnxText;
  }
  const withoutProject = removeElements(slnxText, "Project", projectPath);
  const moved = insertProject(withoutProject, blockAt(slnxText, found), targetPath ?? undefined);
  return moved === withoutProject ? slnxText : moved;
}

/**
 * Moves a solution folder with its subfolders into the folder `targetPath`, or to the solution root when
 * it is `null`, by changing their paths. Throws when the target is the folder itself or below it, or has
 * a folder with this name. No-op if the folder or the target is not found.
 */
export function moveSlnxFolder(slnxText: string, folderPath: string, targetPath: string | null): string {
  if (targetPath !== null && isInFolder(targetPath, folderPath)) {
    throw new Error("Cannot move a solution folder into itself or one of its descendants.");
  }
  if (targetPath !== null && !hasFolder(slnxText, targetPath)) {
    return slnxText;
  }
  return changeFolderPath(slnxText, folderPath, joinFolderPath(targetPath ?? "", folderPath.split("/").at(-1)!));
}

/**
 * Renames the solution folder with this path, which changes the paths of its subfolders too. Throws when
 * the new name is taken. No-op if the folder is not found.
 */
export function renameSlnxFolderEntry(slnxText: string, folderPath: string, newFolderName: string): string {
  const parentPath = folderPath.split("/").slice(0, -1).join("/");
  return changeFolderPath(slnxText, folderPath, joinFolderPath(parentPath, newFolderName));
}

function changeFolderPath(slnxText: string, oldPath: string, newPath: string): string {
  if (oldPath === newPath || !hasFolder(slnxText, oldPath)) {
    return slnxText;
  }
  const text = flattenFolders(slnxText);
  if (!isSameFolder(oldPath, newPath) && hasFolder(text, newPath)) {
    throw folderExists(newPath);
  }
  const edits = scanContainers(text)
    .folders.filter((folder) => folder.name && isInFolder(folder.path, oldPath))
    .map(({ path, name }) => ({
      range: name!,
      replacement: `/${escapeSlnxAttribute(newPath + path.slice(oldPath.length))}/`,
    }));
  return applyEdits(text, edits);
}

/**
 * Removes a solution folder with its subfolders and projects, and the `<BuildDependency>` elements that
 * point to one of these projects. No-op if the folder is not found.
 */
export function removeSlnxFolderEntry(slnxText: string, folderPath: string): string {
  if (!hasFolder(slnxText, folderPath)) {
    return slnxText;
  }
  let text = flattenFolders(slnxText);
  const projects: string[] = [];
  for (;;) {
    const folder = scanContainers(text).folders.find(({ path }) => isInFolder(path, folderPath));
    if (!folder) {
      break;
    }
    for (const tag of slnxTags(text.slice(folder.start, folder.end))) {
      const path = tag.name === "Project" ? slnxAttribute(tag, "Path")?.value : undefined;
      if (path !== undefined) {
        projects.push(path);
      }
    }
    text = removeRange(text, folder);
  }
  return projects.reduce((result, path) => removeElements(result, "BuildDependency", path), text);
}

/**
 * Changes the path of a project from oldPath to newPath, in its own element and in the
 * `<BuildDependency>` elements of other projects. All other text stays as it is.
 */
export function renameSlnxProjectEntry(slnxText: string, oldPath: string, newPath: string): string {
  const edits = slnxTags(slnxText).flatMap((tag) => {
    if (tag.closing || (tag.name !== "Project" && tag.name !== "BuildDependency")) {
      return [];
    }
    const path = slnxAttribute(tag, PATH_ATTRIBUTE[tag.name]);
    return path && isSameProject(path.value, oldPath) ? [{ range: path, replacement: escapeSlnxAttribute(newPath) }] : [];
  });
  return applyEdits(slnxText, edits);
}
