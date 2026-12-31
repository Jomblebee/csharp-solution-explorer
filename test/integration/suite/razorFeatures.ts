// What the Razor server offers and VS Code's client uses on its own: linked editing, colour swatches
// and updating usages when a `.razor` file is renamed. Each test works on scratch files.

import * as assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { scenarioTest, test, waitFor } from "./harness";
import { openFile, withScratchFile } from "./languageServer";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

const COMPONENTS = "src/TaskFlow.Web/Components";
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The position `skip` characters into the `n`th `needle` of the document. */
function at(document: vscode.TextDocument, needle: string, skip = 1, n = 0): vscode.Position {
  let offset = -1;
  for (let i = 0; i <= n; i++) {
    offset = document.getText().indexOf(needle, offset + 1);
  }
  assert.ok(offset >= 0, `"${needle}" is not in ${document.fileName}`);
  return document.positionAt(offset + skip);
}

/** Chooses a solution when a filtered run has none yet: the tree is empty and the server waits without one. */
export async function chooseSolution(): Promise<void> {
  const pending = async (): Promise<boolean> =>
    (await vscode.commands.executeCommand<{ choicePending: boolean }>("csharpSolutionExplorer.internal.activeSolution")).choicePending;
  if (!(await pending())) {
    return;
  }
  // As activeSolution.ts does: accept the quick pick's first entry, TaskFlow.sln.
  let picked = false;
  const picking = vscode.commands.executeCommand("csharpSolutionExplorer.switchSolution").then(() => {
    picked = true;
  });
  await waitFor("the quick pick to accept an entry", 30_000, async () => {
    await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    return picked ? true : undefined;
  });
  await picking;
  await waitFor("the language server to load the solution", 200_000, async () => {
    const status = await vscode.commands.executeCommand<{ phase: string; solution?: string }>("csharpSolutionExplorer.internal.languageServerStatus");
    return status.phase === "running" && status.solution ? true : undefined;
  });
}

const LINKED = `<div>
    <span>text</span>
</div>

<CascadingValue Value="1">
    <p>inside</p>
</CascadingValue>
`;

test("Razor: linked editing changes the closing tag of HTML and component tags", 240_000, async () => {
  await chooseSolution();
  await withScratchFile(`${COMPONENTS}/Linked.razor`, LINKED, async (document) => {
    const editorSettings = vscode.workspace.getConfiguration("editor", document.uri);
    await editorSettings.update("linkedEditing", true, vscode.ConfigurationTarget.Workspace);
    try {
      for (const [tag, inside] of [["span", 2], ["CascadingValue", 3]] as const) {
        const open = at(document, `<${tag}`, 1 + inside);
        await waitFor(`linked ranges for <${tag}>`, 60_000, async () => {
          const found = await vscode.commands.executeCommand<{ ranges: vscode.Range[] } | undefined>(
            "_executeLinkedEditingProvider",
            document.uri,
            open,
          );
          return found?.ranges.length === 2 ? true : undefined;
        });
        console.log(`      linked ranges for <${tag}>: both tags`);
        const expected = tag.slice(0, inside) + "x" + tag.slice(inside);
        let seen = "";
        await waitFor(`typing in <${tag}> to change </${tag}>`, 30_000, async () => {
          const editor = await vscode.window.showTextDocument(document);
          // Away and back, so the editor asks for the ranges again.
          editor.selection = new vscode.Selection(0, 0, 0, 0);
          editor.selection = new vscode.Selection(open, open);
          await sleep(1500);
          await editor.edit((builder) => builder.insert(open, "x"));
          await sleep(300);
          seen = document.getText();
          await vscode.commands.executeCommand("undo");
          return seen.includes(`<${expected}`) && seen.includes(`</${expected}>`) ? true : undefined;
        }).catch((error: unknown) => assert.fail(`${String(error)}\nThe text after typing:\n${seen}`));
      }
    } finally {
      await editorSettings.update("linkedEditing", undefined, vscode.ConfigurationTarget.Workspace);
    }
  });
});

const COLORS = `<p style="color: #ff0000">hex</p>
<p style="background-color: red; border-color: rgb(0, 0, 255)">named and rgb</p>
<MudIcon Style="color: #123456" />
<p style="color: @Accent">from code</p>

<style>
    .swatch { color: #00ff00; background: yellow; }
</style>

@code {
    private string Accent = "#abcdef";
}
`;

test("Razor: colour swatches in style attributes and style blocks", 180_000, async () => {
  await chooseSolution();
  await withScratchFile(`${COMPONENTS}/Colors.razor`, COLORS, async (document) => {
    let found: string[] = [];
    const wanted = ["#ff0000", "red", "rgb(0, 0, 255)", "#00ff00", "yellow"];
    await waitFor("colour swatches", 60_000, async () => {
      const colors = await vscode.commands.executeCommand<vscode.ColorInformation[]>("vscode.executeDocumentColorProvider", document.uri);
      found = (colors ?? []).map((c) => document.getText(c.range));
      return wanted.every((text) => found.includes(text)) ? true : undefined;
    }).catch((error: unknown) => assert.fail(`${String(error)}\nSwatches on: ${JSON.stringify(found)}`));
    console.log(`      swatches on: ${JSON.stringify(found)}`);
  });
});

const badgeUser = (badge: string): string => `<${badge} />
<${badge}></${badge}>

@code {
    private System.Type badge = typeof(${badge});
}
`;

/** Creates a component with code-behind and scoped CSS and a user of it, runs `rename`, and reports the files. */
interface BadgeOptions {
  /** Makes the file names unique: the server may still answer from what the test before left. */
  tag: string;
  /** A user with unsaved changes of its own, open during the rename. */
  dirtyUser?: boolean;
  /** Whether the changed files end up saved, as our Rename does, or in unsaved buffers. */
  saved: boolean;
}

async function renameBadge(rename: (component: vscode.Uri) => Promise<void>, options: BadgeOptions): Promise<void> {
  await chooseSolution();
  const folder = path.join(process.env.CSE_IT_WORKSPACE ?? "", COMPONENTS);
  const file = (name: string): string => path.join(folder, name);
  const [before, after] = [`OldBadge${options.tag}`, `NewBadge${options.tag}`];
  const [userFile, closedFile, dirtyFile] = ["User", "Closed", "Dirty"].map((name) => `Badge${name}${options.tag}.razor`);
  const names = [".razor", ".razor.cs", ".razor.css"].flatMap((ext) => [before + ext, after + ext]);
  writeFileSync(file(`${before}.razor`), '<span class="badge">badge</span>\n');
  writeFileSync(file(`${before}.razor.cs`), `namespace TaskFlow.Web.Components;\n\npublic partial class ${before}\n{\n}\n`);
  writeFileSync(file(`${before}.razor.css`), ".badge { color: red; }\n");
  // A user nobody opens: it must be updated too.
  writeFileSync(file(closedFile), `<${before} />\n`);
  writeFileSync(file(dirtyFile), `<${before} />\n`);
  try {
    await withScratchFile(`${COMPONENTS}/${userFile}`, badgeUser(before), async (user) => {
      await waitFor(`<${before} /> to resolve to its component`, 90_000, async () => {
        const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
          "vscode.executeDefinitionProvider",
          user.uri,
          at(user, before, 3),
        );
        const targets = (found ?? []).map((l) => ("targetUri" in l ? l.targetUri : l.uri).path);
        return targets.some((target) => target.endsWith(`/${before}.razor`) || target.endsWith(`/${before}.razor.cs`)) ? true : undefined;
      });
      let dirty: vscode.TextDocument | undefined;
      if (options.dirtyUser) {
        dirty = await openFile(`${COMPONENTS}/${dirtyFile}`);
        const edit = new vscode.WorkspaceEdit();
        edit.insert(dirty.uri, new vscode.Position(1, 0), "<p>work in progress</p>\n");
        await vscode.workspace.applyEdit(edit);
      }
      await rename(vscode.Uri.file(file(`${before}.razor`)));
      let state = "";
      await waitFor("the usages and nested files to be renamed", 60_000, async () => {
        const files = names.filter((name) => existsSync(file(name)));
        const codeBehind = files.find((name) => name.endsWith(".razor.cs"));
        const code = codeBehind ? (await vscode.workspace.openTextDocument(file(codeBehind))).getText() : "";
        const closed = await vscode.workspace.openTextDocument(file(closedFile));
        state = `files: ${files.join(", ")}\n${closedFile} (unsaved: ${closed.isDirty}):\n${closed.getText()}${userFile}:\n${user.getText()}code-behind:\n${code}`;
        return files.join() === `${after}.razor,${after}.razor.cs,${after}.razor.css` &&
          !user.getText().includes(before) &&
          closed.getText().includes(`<${after}`) &&
          code.includes(`class ${after}`)
          ? true
          : undefined;
      }).catch((error: unknown) => assert.fail(`${String(error)}\n${state}`));
      const unsaved = (): string =>
        vscode.workspace.textDocuments
          .filter((d) => d.isDirty)
          .map((d) => path.basename(d.fileName))
          .sort()
          .join();
      const expected = options.saved ? (dirty ? dirtyFile : "") : [closedFile, dirtyFile, userFile, `${after}.razor.cs`].join();
      await waitFor(`only [${expected}] to be unsaved`, 30_000, () => (unsaved() === expected ? true : undefined)).catch(
        (error: unknown) => assert.fail(`${String(error)}\nUnsaved: ${unsaved()}`),
      );
      if (options.saved) {
        assert.ok(readFileSync(file(closedFile), "utf8").includes(`<${after} />`));
        assert.ok(readFileSync(file(`${after}.razor.cs`), "utf8").includes(`class ${after}`));
      }
      if (dirty) {
        assert.match(dirty.getText(), new RegExp(`<${after} />\\r?\\n<p>work in progress`));
        assert.equal(readFileSync(file(dirtyFile), "utf8"), `<${before} />\n`, "the user's unsaved file was saved");
      }
    });
  } finally {
    // Also the files not open in an editor: left unsaved, the next test would find them changed already.
    await Promise.all(vscode.workspace.textDocuments.filter((d) => d.isDirty).map((d) => d.save()));
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    [...names, closedFile, dirtyFile].forEach((name) => rmSync(file(name), { force: true }));
  }
}

test("Razor: renaming a .razor file through a WorkspaceEdit updates its usages", 240_000, async () => {
  await renameBadge(renameThroughEdit, { tag: "A", saved: false });
});

async function renameThroughEdit(component: vscode.Uri): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.renameFile(component, component.with({ path: component.path.replace("OldBadge", "NewBadge") }));
  assert.ok(await vscode.workspace.applyEdit(edit), "the rename was not applied");
}

/** Runs our Rename on the open file, as F2 does, answering the new name. */
async function renameInTree(component: vscode.Uri): Promise<void> {
  const window = vscode.window as { showInputBox: typeof vscode.window.showInputBox };
  const showInputBox = window.showInputBox;
  let asked = 0;
  window.showInputBox = (options) => {
    // On a slow machine the tree still has Routes.razor selected: cancelled, or that one is renamed.
    if (options?.value !== path.basename(component.path)) {
      return Promise.resolve(undefined);
    }
    asked++;
    return Promise.resolve(path.basename(component.path, ".razor").replace("Old", "New"));
  };
  try {
    await vscode.commands.executeCommand("csharpSolutionExplorer.view.focus");
    await waitFor("Rename to ask for the new name", 60_000, async () => {
      await openFile(`${COMPONENTS}/Routes.razor`);
      await openFile(`${COMPONENTS}/${path.basename(component.path)}`);
      await sleep(1000);
      await vscode.commands.executeCommand("csharpSolutionExplorer.rename");
      return asked > 0 || !existsSync(component.fsPath) ? true : undefined;
    });
  } finally {
    window.showInputBox = showInputBox;
  }
}

test("Razor: the Solution Explorer's Rename renames a component with its nested files and saves the usages", 240_000, async () => {
  await renameBadge(renameInTree, { tag: "B", saved: true, dirtyUser: true });
});

test("Razor: the Solution Explorer's Rename leaves the usages unsaved with files.refactoring.autoSave off", 240_000, async () => {
  const files = vscode.workspace.getConfiguration("files");
  await files.update("refactoring.autoSave", false, vscode.ConfigurationTarget.Workspace);
  try {
    await renameBadge(renameInTree, { tag: "C", saved: false });
  } finally {
    await files.update("refactoring.autoSave", undefined, vscode.ConfigurationTarget.Workspace);
  }
});

// The folder of this scenario holds a `#` (see runIntegration.ts), where a new component starts with a wrong
// namespace; generatedConfigSync.ts makes the server correct it.
scenarioTest("single", "Razor: renaming a component in a folder with '#' renames the class in its .razor.cs", 240_000, async () => {
  const web = path.join(process.env.CSE_IT_WORKSPACE ?? "", "src/TaskFlow.Web");
  // A component that is there while the project loads is in the generated .editorconfig already, and right.
  await waitFor("the server to know the existing components", 200_000, async () => {
    const generated = readdirSync(path.join(web, "obj"), { recursive: true, encoding: "utf8" }).find((name) =>
      name.endsWith("TaskFlow.Web.GeneratedMSBuildEditorConfig.editorconfig"),
    );
    if (!generated || !readFileSync(path.join(web, "obj", generated), "utf8").includes("Routes.razor")) {
      return undefined;
    }
    const app = await openFile(`${COMPONENTS}/App.razor`);
    const found = await vscode.commands.executeCommand<vscode.Location[]>("vscode.executeDefinitionProvider", app.uri, at(app, "<Routes", 3));
    return found?.length ? true : undefined;
  });
  await renameBadge(renameThroughEdit, { tag: "D", saved: false });
});
