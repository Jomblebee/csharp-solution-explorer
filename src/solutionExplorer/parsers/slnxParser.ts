import { ProjectNode, SolutionFolderNode, SolutionTreeNode } from "./slnParser.js";
import { joinFolderPath, slnxAttribute, slnxTags, stripFolderSlashes } from "./slnxElements.js";

/**
 * Post-processes a flat list of SolutionTreeNodes and groups any SolutionFolderNodes
 * whose names contain "/" into a proper nested hierarchy of virtual path-segment folders.
 *
 * For example, sibling nodes named "src/base/A" and "src/base/B" become:
 *   SolutionFolderNode "src" (isVirtual)
 *     SolutionFolderNode "base" (isVirtual)
 *       SolutionFolderNode "A"
 *       SolutionFolderNode "B"
 *
 * Every folder's guid becomes its full path below `parentPath` ("src/base/A"), because folders in
 * different parents can share a name. Folder names are compared like `dotnet` does, ignoring case.
 * ProjectNodes pass through unchanged.
 * Insertion order is preserved relative to the first occurrence of each path prefix.
 */
export function nestPathBasedFolders(nodes: SolutionTreeNode[], parentPath = ""): SolutionTreeNode[] {
  const result: SolutionTreeNode[] = [];
  const foldersByName = new Map<string, SolutionFolderNode>();

  for (const node of nodes) {
    if (node.kind === "solutionFolder" && node.name.includes("/")) {
      const slashIdx = node.name.indexOf("/");
      const firstSeg = node.name.substring(0, slashIdx);
      const remainder = node.name.substring(slashIdx + 1);

      let parentFolder = foldersByName.get(firstSeg.toLowerCase());
      if (!parentFolder) {
        parentFolder = {
          kind: "solutionFolder",
          guid: joinFolderPath(parentPath, firstSeg),
          name: firstSeg,
          children: [],
          isVirtual: true,
        };
        foldersByName.set(firstSeg.toLowerCase(), parentFolder);
        result.push(parentFolder);
      }
      parentFolder.children.push({ ...node, name: remainder });
    } else if (node.kind === "solutionFolder") {
      // An explicit folder (e.g. "/tests/") can share a name with the first path
      // segment of another folder (e.g. "/tests/base/"). Merge them into a single
      // node instead of letting a real and a virtual folder coexist as siblings.
      const existingFolder = foldersByName.get(node.name.toLowerCase());
      if (existingFolder) {
        existingFolder.children.push(...node.children);
        if (!node.isVirtual) {
          existingFolder.isVirtual = undefined;
        }
      } else {
        node.guid = joinFolderPath(parentPath, node.name);
        foldersByName.set(node.name.toLowerCase(), node);
        result.push(node);
      }
    } else {
      result.push(node);
    }
  }

  for (const folder of foldersByName.values()) {
    folder.children = nestPathBasedFolders(folder.children, folder.guid);
  }

  return result;
}

function deriveProjectName(relativePath: string): string {
  const base = relativePath.split("/").pop() ?? relativePath;
  return base.replace(/\.[^.]+$/, "");
}

/**
 * Parses a .slnx file's text content and returns a SolutionTreeNode[] tree.
 * A folder's `Name` is its whole path ("/src/core/") in a flat list of folders. Earlier versions of this
 * extension nested the folders as XML elements instead, which `dotnet` ignores; those are read too.
 * ProjectNode.guid is the normalized relativePath, SolutionFolderNode.guid the folder's full path.
 */
export function parseSlnxFile(slnxText: string): SolutionTreeNode[] {
  const roots: SolutionTreeNode[] = [];
  const stack: SolutionFolderNode[] = [];

  for (const tag of slnxTags(slnxText)) {
    const siblings = stack.at(-1)?.children ?? roots;
    if (tag.name === "Project" && !tag.closing) {
      const relativePath = slnxAttribute(tag, "Path")?.value.replace(/\\/g, "/");
      if (relativePath) {
        const node: ProjectNode = { kind: "project", guid: relativePath, name: deriveProjectName(relativePath), relativePath };
        siblings.push(node);
      }
    } else if (tag.name === "Folder" && tag.closing) {
      stack.pop();
    } else if (tag.name === "Folder") {
      const name = stripFolderSlashes(slnxAttribute(tag, "Name")?.value ?? "");
      const folder: SolutionFolderNode = { kind: "solutionFolder", guid: name, name, children: [] };
      siblings.push(folder);
      if (!tag.selfClosing) {
        stack.push(folder);
      }
    }
  }

  return nestPathBasedFolders(roots);
}
