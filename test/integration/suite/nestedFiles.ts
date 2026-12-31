// A file with nested files is one unit in the Solution Explorer: copy, cut, paste, drag, delete and
// rename, on scratch files in the sample. The commands act on the tree's selection, which follows
// the active editor, as the keyboard shortcuts do.

import * as assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { SolutionTreeDragAndDropController } from "../../../src/solutionExplorer/tree/dragAndDropController";
import { ProjectFileTreeBuilder } from "../../../src/solutionExplorer/tree/projectFileTree";
import { NestedFileTreeItem } from "../../../src/solutionExplorer/tree/treeItems";
import { test, waitFor } from "./harness";
import { openFile } from "./languageServer";
import { chooseSolution } from "./razorFeatures";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

const PROJECT = "src/TaskFlow.Web";
const SCRATCH = `${PROJECT}/CseScratch`;
const GROUP = ["CseGroup.razor", "CseGroup.razor.cs", "CseGroup.razor.css"];
const OTHER = ["CseOther.razor", "CseOther.razor.cs"];
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
export const full = (relative: string): string => path.join(process.env.CSE_IT_WORKSPACE ?? "", relative);
const list = (folder: string): string => readdirSync(full(folder)).sort().join();
const names = (...groups: string[][]): string => groups.flat().sort().join();
export const command = (id: string): Thenable<unknown> => vscode.commands.executeCommand(`csharpSolutionExplorer.${id}`);

function write(folder: string, files: string[]): void {
  mkdirSync(full(folder), { recursive: true });
  for (const name of files) {
    writeFileSync(full(`${folder}/${name}`), name.endsWith(".cs") ? "// code\n" : "<p>x</p>\n");
  }
}

async function withScratchFolder(body: () => Promise<void>): Promise<void> {
  await chooseSolution();
  rmSync(full(SCRATCH), { recursive: true, force: true });
  write(`${SCRATCH}/Source`, GROUP);
  write(`${SCRATCH}/Target`, OTHER);
  try {
    await vscode.commands.executeCommand("csharpSolutionExplorer.view.focus");
    await body();
  } finally {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    rmSync(full(SCRATCH), { recursive: true, force: true });
  }
}

type Window = Record<"showWarningMessage" | "showErrorMessage", (message: string) => Promise<string | undefined>>;

/** Answers the warning dialogs with `answer` and collects the warnings and errors shown while `body` runs. */
async function withDialogs(answer: string | undefined, body: (shown: string[]) => Promise<void>): Promise<void> {
  const window = vscode.window as unknown as Window;
  const { showWarningMessage, showErrorMessage } = window;
  const shown: string[] = [];
  window.showWarningMessage = (message) => (shown.push(message), Promise.resolve(answer));
  window.showErrorMessage = (message) => (shown.push(message), Promise.resolve(undefined));
  try {
    await body(shown);
  } finally {
    Object.assign(window, { showWarningMessage, showErrorMessage });
  }
}

/** Opens the file and waits until the tree has selected it: Delete, cancelled, names the selection. */
export async function select(relative: string): Promise<void> {
  const name = path.basename(relative);
  await withDialogs(undefined, async (shown) => {
    await waitFor(`${name} to be selected in the tree`, 60_000, async () => {
      await openFile(`${PROJECT}/Components/Routes.razor`);
      await openFile(relative);
      await sleep(700);
      shown.length = 0;
      await command("delete");
      return shown.some((message) => message.startsWith(`Delete '${name}'`)) ? true : undefined;
    });
  });
}

export const becomes = (folder: string, expected: string): Promise<true> =>
  waitFor<true>(`${folder} to hold ${expected}`, 30_000, () => (list(folder) === expected ? true : undefined)).catch(
    (error: unknown) => assert.fail(`${String(error)}\nIt holds: ${list(folder)}`),
  );

test("Nested files: copy and paste beside the parent copies the group under matching names", 180_000, async () => {
  await withScratchFolder(async () => {
    await select(`${SCRATCH}/Source/CseGroup.razor`);
    await command("copy");
    const copies = (suffix: string) => GROUP.map((name) => name.replace("CseGroup", `CseGroup${suffix}`));
    await command("paste");
    await becomes(`${SCRATCH}/Source`, names(GROUP, copies(" copy")));
    await select(`${SCRATCH}/Source/CseGroup.razor`);
    await command("paste");
    await becomes(`${SCRATCH}/Source`, names(GROUP, copies(" copy"), copies(" copy 2")));
  });
});

test("Nested files: cut and paste moves the group, or nothing when one name is taken", 180_000, async () => {
  await withScratchFolder(async () => {
    write(`${SCRATCH}/Target`, ["CseGroup.razor.css"]);
    await select(`${SCRATCH}/Source/CseGroup.razor`);
    await command("cut");
    // Paste beside a nesting parent.
    await select(`${SCRATCH}/Target/CseOther.razor`);
    await withDialogs(undefined, async (shown) => {
      await command("paste");
      assert.match(shown.join("\n"), /could not be moved: 'CseGroup\.razor\.css' already exists/);
    });
    assert.equal(list(`${SCRATCH}/Source`), names(GROUP));
    assert.equal(list(`${SCRATCH}/Target`), names(OTHER, ["CseGroup.razor.css"]));

    rmSync(full(`${SCRATCH}/Target/CseGroup.razor.css`));
    await select(`${SCRATCH}/Source/CseGroup.razor`);
    await command("cut");
    await select(`${SCRATCH}/Target/CseOther.razor`);
    await command("paste");
    await becomes(`${SCRATCH}/Target`, names(GROUP, OTHER));
    assert.equal(list(`${SCRATCH}/Source`), "");
  });
});

// A drag cannot be started from a test: the controller gets nodes built as the tree builds them.
test("Nested files: dropping a parent and its nested file onto a parent moves the group once", 180_000, async () => {
  await withScratchFolder(async () => {
    const builder = new ProjectFileTreeBuilder();
    const root = vscode.Uri.file(full(PROJECT));
    const nodes = (folder: string) =>
      builder.getFsChildren(vscode.Uri.file(full(folder)), root, { compile: new Set(), none: new Set(), content: new Set() });
    const [parent] = nodes(`${SCRATCH}/Source`);
    assert.ok(parent instanceof NestedFileTreeItem);
    const [target] = nodes(`${SCRATCH}/Target`);
    assert.ok(target instanceof NestedFileTreeItem);
    const companions = nodes(`${SCRATCH}/Source`).flatMap((node) => (node instanceof NestedFileTreeItem ? node.companions : []));
    const child = Object.assign(Object.create(Object.getPrototypeOf(parent) as object), parent, {
      entry: companions[0],
      companions: [],
    }) as NestedFileTreeItem;

    const controller = new SolutionTreeDragAndDropController({ refresh: () => undefined } as never);
    const transfer = new vscode.DataTransfer();
    controller.handleDrag([child, parent], transfer);
    await withDialogs("Move", async (shown) => {
      await controller.handleDrop(target, transfer);
      assert.deepEqual(shown, ["Move 2 items into 'Target'?"]);
    });
    await becomes(`${SCRATCH}/Target`, names(GROUP, OTHER));
    assert.equal(list(`${SCRATCH}/Source`), "");
  });
});

test("Nested files: Delete names the nested files and removes the group", 180_000, async () => {
  await withScratchFolder(async () => {
    await select(`${SCRATCH}/Source/CseGroup.razor`);
    await withDialogs("Delete", async (shown) => {
      await command("delete");
      assert.deepEqual(shown, [
        "Delete 'CseGroup.razor' and its nested files 'CseGroup.razor.cs', 'CseGroup.razor.css'? The files will be moved to the trash.",
      ]);
    });
    assert.ok(!existsSync(full(`${SCRATCH}/Source/CseGroup.razor`)));
    assert.equal(list(`${SCRATCH}/Source`), "");
  });
});

test("Nested files: Rename without the language server renames the group, or nothing on a conflict", 300_000, async () => {
  await withScratchFolder(async () => {
    const window = vscode.window as { showInputBox: typeof vscode.window.showInputBox };
    const showInputBox = window.showInputBox;
    window.showInputBox = () => Promise.resolve("CseNew");
    await command("languageServer.stop");
    try {
      write(`${SCRATCH}/Source`, ["CseNew.razor.css"]);
      await select(`${SCRATCH}/Source/CseGroup.razor`);
      await withDialogs(undefined, async (shown) => {
        await command("rename");
        assert.match(shown.join("\n"), /'CseNew\.razor\.css' already exists/);
      });
      assert.equal(list(`${SCRATCH}/Source`), names(GROUP, ["CseNew.razor.css"]));

      rmSync(full(`${SCRATCH}/Source/CseNew.razor.css`));
      await select(`${SCRATCH}/Source/CseGroup.razor`);
      await command("rename");
      await becomes(`${SCRATCH}/Source`, names(GROUP.map((name) => name.replace("CseGroup", "CseNew"))));
    } finally {
      window.showInputBox = showInputBox;
      await command("languageServer.start");
      await waitFor("the language server to run again", 200_000, async () => {
        const status = await vscode.commands.executeCommand<{ phase: string }>("csharpSolutionExplorer.internal.languageServerStatus");
        return status.phase === "running" ? true : undefined;
      });
    }
  });
});

test("the tree selects the editor's file when it is shown again after a change", 60_000, async () => {
  await chooseSolution();
  const files = ["Routes.razor", "App.razor"];
  await withDialogs(undefined, async (shown) => {
    // Loading the shown tree and revealing the file must not get in each other's way; often enough to see it.
    for (let round = 0; round < 10; round++) {
      const name = files[round % 2];
      await vscode.commands.executeCommand("workbench.view.explorer");
      await openFile(`${PROJECT}/Components/${name}`);
      await sleep(300);
      await command("refresh");
      await sleep(300);
      await command("view.focus");
      shown.length = 0;
      await waitFor(`${name} to be selected in round ${round}`, 5_000, async () => {
        await command("delete");
        return shown.some((message) => message.startsWith(`Delete '${name}'`)) ? true : undefined;
      });
    }
  });
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
});
