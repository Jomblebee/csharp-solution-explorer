import { vscode } from "../../shared/vscodeStub.js";
import { test } from "node:test";
import assert from "node:assert/strict";

vscode.TreeItem = class {};

test("a click opens through vscode.open, which keeps the focus in the tree", async () => {
  const { FileTreeItem, NestedFileTreeItem, ProjectReferenceTreeItem } = await import(
    "../../../src/solutionExplorer/tree/treeItems.js"
  );
  const { opensFile } = await import("../../../src/solutionExplorer/tree/treeReveal.js");
  const uri = { fsPath: "/repo/App/Program.cs" } as never;
  const entry = { name: "Program.cs", uri, isDirectory: false, isExcluded: false } as never;
  const items = [
    new FileTreeItem(entry),
    new NestedFileTreeItem(entry, []),
    new ProjectReferenceTreeItem({ name: "Lib", uri, hasChildren: false, isTransitive: false } as never),
  ];
  for (const item of items) {
    assert.equal(item.command?.command, "vscode.open");
    assert.deepEqual(item.command?.arguments, [uri]);
  }

  // Auto reveal leaves the selection on the node that opened the file.
  assert.equal(opensFile([items[2]], "/repo/App/Program.cs"), true);
  assert.equal(opensFile([items[2]], "/repo/App/Other.cs"), false);
  assert.equal(opensFile([], "/repo/App/Program.cs"), false);
});
