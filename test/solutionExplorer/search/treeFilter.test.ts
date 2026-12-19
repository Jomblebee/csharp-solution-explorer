import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { filterIndexedTree, IndexedTree } from "../../../src/solutionExplorer/search/treeFilter.js";

interface Node {
  name: string;
  file: boolean;
}

const node = (name: string, file = false): Node => ({ name, file });

function sampleTree(): { tree: IndexedTree<Node>; n: Record<string, Node> } {
  const n = {
    sln: node("App.sln"),
    api: node("Api"),
    program: node("Program.cs", true),
    appsettings: node("appsettings.json", true),
    controllers: node("Controllers"),
    tasks: node("TasksController.cs", true),
    core: node("Core"),
    item: node("TaskItem.cs", true),
    page: node("Page.xaml", true),
    pageCs: node("Page.xaml.cs", true),
  };
  const tree: IndexedTree<Node> = {
    roots: [n.sln],
    childrenOf: new Map([
      [n.sln, [n.api, n.core]],
      [n.api, [n.program, n.appsettings, n.controllers, n.page]],
      [n.controllers, [n.tasks]],
      [n.core, [n.item]],
      [n.page, [n.pageCs]],
    ]),
  };
  return { tree, n };
}

const byName = (query: string) => (x: Node) => x.file && x.name.toLowerCase().includes(query);

describe("filterIndexedTree", () => {
  it("keeps only the branches that lead to a match", () => {
    const { tree, n } = sampleTree();
    const result = filterIndexedTree(tree, byName("controller"));
    assert.deepEqual(result.roots, [n.sln]);
    assert.deepEqual(result.childrenOf.get(n.sln), [n.api]);
    assert.deepEqual(result.childrenOf.get(n.api), [n.controllers]);
    assert.deepEqual(result.childrenOf.get(n.controllers), [n.tasks]);
    assert.deepEqual(result.matches, [n.tasks]);
    assert.equal(result.childrenOf.has(n.core), false);
  });

  it("records parents for every kept non-root node", () => {
    const { tree, n } = sampleTree();
    const result = filterIndexedTree(tree, byName("taskscontroller"));
    assert.equal(result.parentOf.get(n.tasks), n.controllers);
    assert.equal(result.parentOf.get(n.controllers), n.api);
    assert.equal(result.parentOf.get(n.api), n.sln);
    assert.equal(result.parentOf.has(n.sln), false);
  });

  it("keeps a matching nesting parent but drops its non-matching companions", () => {
    const { tree, n } = sampleTree();
    const result = filterIndexedTree(tree, (x) => x.file && x.name === "Page.xaml");
    assert.deepEqual(result.childrenOf.get(n.api), [n.page]);
    assert.deepEqual(result.childrenOf.get(n.page), []);
    assert.deepEqual(result.matches, [n.page]);
  });

  it("keeps a nesting parent when only a companion matches", () => {
    const { tree, n } = sampleTree();
    const result = filterIndexedTree(tree, byName("xaml.cs"));
    assert.deepEqual(result.childrenOf.get(n.page), [n.pageCs]);
    assert.deepEqual(result.matches, [n.pageCs]);
  });

  it("returns an empty tree when nothing matches", () => {
    const { tree } = sampleTree();
    const result = filterIndexedTree(tree, byName("nothing-like-this"));
    assert.deepEqual(result.roots, []);
    assert.deepEqual(result.matches, []);
  });

  it("lists matches in tree order across projects", () => {
    const { tree, n } = sampleTree();
    const result = filterIndexedTree(tree, byName(".cs"));
    assert.deepEqual(result.matches, [n.program, n.tasks, n.pageCs, n.item]);
  });
});
