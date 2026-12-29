import * as path from "node:path";
import { parseProjectReferences } from "./parsers/csprojReader.js";

/**
 * The way from project `from` to project `to` along their references, both included — so a reference from
 * `to` to `from` would close a circle, which MSBuild refuses to build (MSB4006). Undefined when there is none.
 * `read` gives a project file's text; one that cannot be read has no references.
 */
export async function findReferencePath(
  from: string,
  to: string,
  read: (fsPath: string) => Promise<string>,
): Promise<string[] | undefined> {
  const target = path.resolve(to).toLowerCase();
  const seen = new Set([path.resolve(from).toLowerCase()]);
  // Breadth first, so the shortest way is found; reading each project once also ends on existing circles.
  const queue: string[][] = [[path.resolve(from)]];
  for (let way = queue.shift(); way; way = queue.shift()) {
    const project = way[way.length - 1];
    if (project.toLowerCase() === target) {
      return way;
    }
    const text = await read(project).catch(() => "");
    for (const { relativePath } of parseProjectReferences(text)) {
      const next = path.resolve(path.dirname(project), relativePath);
      if (!seen.has(next.toLowerCase())) {
        seen.add(next.toLowerCase());
        queue.push([...way, next]);
      }
    }
  }
  return undefined;
}
