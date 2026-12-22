/** Solution and project files come from anywhere, so no text may make a parser backtrack for long. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renameInProjectReferences } from "../../../src/solutionExplorer/parsers/csprojWriter.js";
import { parseLaunchSettings } from "../../../src/solutionExplorer/parsers/launchSettingsReader.js";
import { addNestedProjectRelation, addProjectEntry, removeNestedProjectRelation } from "../../../src/solutionExplorer/parsers/slnWriter.js";
import { slnxAttribute, slnxTags } from "../../../src/solutionExplorer/parsers/slnxElements.js";
import { addSlnxFolderEntry, addSlnxProjectEntry, removeSlnxProjectEntry } from "../../../src/solutionExplorer/parsers/slnxWriter.js";

const N = 50_000;
const LIMIT_MS = 1000;

/** Runs the parser and fails when it takes longer than a linear one could. Errors about the text are fine. */
function inTime(name: string, run: () => unknown): void {
  const started = performance.now();
  try {
    run();
  } catch {
    // Not a valid file.
  }
  const ms = performance.now() - started;
  assert.ok(ms < LIMIT_MS, `${name} took ${Math.round(ms)} ms`);
}

test(".slnx: repeated and unclosed comments, tags and quotes", () => {
  // Folders nested as elements are rewritten first, which looks at what follows the parent folder.
  const folder = '<Solution>\n  <Folder Name="/a/">\n    <Folder Name="n">\n    </Folder>\n  </Folder>';
  // Backtracked exponentially: comments behind the element that others are added after, and no newline.
  for (const tail of ["<!---->".repeat(N) + "x", "<!-- -->".repeat(N) + "<!--", " ".repeat(N) + "x"]) {
    const text = `${folder}${tail}\n</Solution>\n`;
    inTime("add project", () => addSlnxProjectEntry(text, "b/B.csproj"));
    inTime("add folder", () => addSlnxFolderEntry(text, "b"));
    inTime("remove project", () => removeSlnxProjectEntry(text, "b/B.csproj"));
  }
  for (const text of ["<a".repeat(N), "<" + "a".repeat(N), "<a ".repeat(N), '<a "'.repeat(N), "<!--".repeat(N), " ".repeat(N)]) {
    inTime(`tags of ${text.slice(0, 8)}`, () => slnxTags(text));
  }
  const [tag] = slnxTags(`<Folder ${"a".repeat(N)} />`);
  inTime("attribute", () => slnxAttribute(tag, "Name"));
  const spaced = `<Solution>\n  <Folder${" ".repeat(N)}Name="/a/" />\n</Solution>\n`;
  inTime("self-closing folder", () => addSlnxProjectEntry(spaced, "b/B.csproj", "a"));
});

test(".sln: blank lines and sections that are never closed", () => {
  for (const text of ["\n".repeat(N), "GlobalSection(NestedProjects) = preSolution".repeat(5000), " ".repeat(N)]) {
    inTime("add project", () => addProjectEntry(text, "{A}", "n", "p", "{B}"));
    inTime("nest", () => addNestedProjectRelation(text, "{A}", "{B}"));
    inTime("unnest", () => removeNestedProjectRelation(text, "{A}"));
  }
});

test(".csproj and launchSettings.json: unclosed tags, strings and comments", () => {
  const renames = [{ from: "/p/Old", toName: "New" }];
  for (const text of ["<ProjectReference ".repeat(N), '<ProjectReference "'.repeat(N)]) {
    inTime("rename references", () => renameInProjectReferences(text, "/p", renames, false));
  }
  for (const text of ['"' + '\\"'.repeat(N), "/*".repeat(N), '"\\'.repeat(N)]) {
    inTime(`launch settings ${text.slice(0, 4)}`, () => parseLaunchSettings(text));
  }
});
