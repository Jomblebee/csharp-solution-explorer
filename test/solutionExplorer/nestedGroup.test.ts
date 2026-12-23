import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import {
  companionRenames,
  deleteAll,
  dropCovered,
  nestedDeleteMessage,
  resolveCopyNames,
  transferAll,
  wasDirtyBefore,
} from "../../src/solutionExplorer/nestedGroup.js";

const p = (...segments: string[]) => path.join(path.sep, ...segments);
const taken = (...names: string[]) => (name: string) => names.includes(name);
const fail = (): Promise<never> => Promise.reject(new Error("locked"));

describe("resolveCopyNames", () => {
  const group = ["X.razor", "X.razor.cs", "X.razor.css"];

  it("keeps the names when all are free", () => {
    assert.deepEqual(resolveCopyNames(group, false, taken()), group);
  });

  it("renames the whole group when one name is taken, so it still nests", () => {
    assert.deepEqual(resolveCopyNames(group, false, taken("X.razor.css")), ["X copy.razor", "X copy.razor.cs", "X copy.razor.css"]);
    assert.deepEqual(resolveCopyNames(group, false, taken("X.razor", "X copy.razor.cs")), [
      "X copy 2.razor",
      "X copy 2.razor.cs",
      "X copy 2.razor.css",
    ]);
  });

  it("follows the parent's stem in the other nesting rules", () => {
    assert.deepEqual(resolveCopyNames(["R.resx", "R.Designer.cs"], false, taken("R.resx")), ["R copy.resx", "R copy.Designer.cs"]);
    assert.deepEqual(resolveCopyNames(["site.css", "site.min.css"], false, taken("site.css")), ["site copy.css", "site copy.min.css"]);
  });
});

describe("dropCovered", () => {
  it("handles a nested file selected with its parent, or a file selected twice, once", () => {
    const parent = { path: "X.razor", companions: [{ path: "X.razor.cs" }] };
    assert.deepEqual(dropCovered([{ path: "X.razor.cs" }, parent, parent, { path: "Y.cs" }]), [parent, { path: "Y.cs" }]);
  });
});

describe("transferAll", () => {
  const steps = [
    { from: "a", to: "b" },
    { from: "c", to: "d" },
    { from: "e", to: "f" },
  ];

  it("undoes the finished steps, last first, when one fails", async () => {
    const log: string[] = [];
    await assert.rejects(
      transferAll(
        steps,
        async (step) => (step.from === "e" ? fail() : void log.push(`do ${step.from}`)),
        async (step) => void log.push(`undo ${step.from}`),
      ),
      /^Error: locked\.$/,
    );
    assert.deepEqual(log, ["do a", "do c", "undo c", "undo a"]);
  });

  it("names what could not be undone", async () => {
    await assert.rejects(
      transferAll(steps, async (step) => (step.from === "c" ? fail() : undefined), fail),
      /Could not be undone: 'b'\./,
    );
  });
});

describe("deleteAll", () => {
  it("stops at a failure and names the files still there", async () => {
    const removed: string[] = [];
    await assert.rejects(
      deleteAll([p("X.razor.cs"), p("X.razor.css"), p("X.razor")], async (file) =>
        file.endsWith(".css") ? fail() : void removed.push(file),
      ),
      /Could not delete 'X\.razor\.css': locked\. Still there: 'X\.razor\.css', 'X\.razor'\./,
    );
    assert.deepEqual(removed, [p("X.razor.cs")]);
  });

  it("names the nested files in the confirmation", () => {
    assert.equal(
      nestedDeleteMessage("X.razor", ["X.razor.cs", "X.razor.css"]),
      "Delete 'X.razor' and its nested files 'X.razor.cs', 'X.razor.css'? The files will be moved to the trash.",
    );
  });
});

describe("companionRenames", () => {
  it("renames the files named after the parent", () => {
    assert.deepEqual(companionRenames({ from: p("A.razor"), to: p("B.razor") }, [p("A.razor.cs"), p("Other.cs")]), [
      { from: p("A.razor.cs"), to: p("B.razor.cs") },
    ]);
  });
});

describe("wasDirtyBefore", () => {
  const rename = { from: p("d", "A.razor"), to: p("d", "B.razor") };
  const dirty = new Set([p("d", "A.razor"), p("d", "A.razor.cs"), p("d", "User.razor")]);

  it("finds a file under its old name, and a nested one", () => {
    for (const file of [p("d", "User.razor"), p("d", "B.razor"), p("d", "B.razor.cs")]) {
      assert.equal(wasDirtyBefore(file, dirty, rename), true, file);
    }
  });

  it("is false for a file only the rename touched", () => {
    for (const file of [p("d", "Closed.razor"), p("d", "B.razor.css"), p("d", "B.razorx")]) {
      assert.equal(wasDirtyBefore(file, dirty, rename), false, file);
    }
  });

  it("follows a renamed folder", () => {
    const folder = { from: p("old"), to: p("new") };
    assert.equal(wasDirtyBefore(p("new", "x.cs"), new Set([p("old", "x.cs")]), folder), true);
  });
});
