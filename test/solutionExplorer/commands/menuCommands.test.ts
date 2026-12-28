import { vscode } from "../../shared/vscodeStub.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const commands = new Map<string, (...args: unknown[]) => unknown>();
const warnings: string[] = [];
vscode.commands.registerCommand = (id: string, run: (...args: unknown[]) => unknown) => commands.set(id, run);
vscode.window.showWarningMessage = async (message: string) => void warnings.push(message);
vscode.Uri.file = (fsPath: string) => ({ fsPath });
vscode.Uri.joinPath = (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: path.join(base.fsPath, ...parts) });

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../package.json"), "utf8"));
const menus = manifest.contributes.menus;
/** The commands of a node's context menu, without the two that act on the whole solution. */
const NODE_COMMANDS: string[] = [...menus["view/item/context"], ...menus["csharpSolutionExplorer.newItem"]]
  .filter((entry) => entry.command && !/\.(openPackageManager|switchSolution)$/.test(entry.command))
  .map((entry) => entry.command);

test("no command of the context menu acts on the selection when the clicked node is lost", async () => {
  const { registerSolutionExplorerCommands } = await import("../../../src/solutionExplorer/commands/commands.js");
  const touched: string[] = [];
  // Whatever reads the selection would act on a node that was not clicked.
  const treeView = {
    get selection(): unknown[] {
      touched.push("selection");
      return [{}];
    },
  };
  const { registerHotReload } = await import("../../../src/hotReload/hotReload.js");
  registerHotReload({ subscriptions: [] } as never, {} as never);
  registerSolutionExplorerCommands({ subscriptions: [] } as never, {} as never, treeView as never);

  assert.ok(NODE_COMMANDS.length > 30);
  for (const id of NODE_COMMANDS) {
    const run = commands.get(id);
    assert.ok(run, `${id} is not registered`);
    warnings.length = 0;
    await run(undefined, undefined);
    assert.equal(warnings.length, 1, `${id} ran without its node`);
    assert.match(warnings[0], /tree was reloading/);
  }
  assert.deepEqual(touched, []);
});

test("a command without arguments (keybinding, palette) still gets to the selection", async () => {
  const { registerNodeCommand } = await import("../../../src/solutionExplorer/commands/nodeCommand.js");
  const received: unknown[][] = [];
  registerNodeCommand("probe", (...args: unknown[]) => received.push(args));
  warnings.length = 0;
  commands.get("probe")!();
  commands.get("probe")!("node", undefined);
  commands.get("probe")!("node", ["node", undefined]);
  assert.deepEqual(received, [[], ["node", undefined]]);
  assert.equal(warnings.length, 1);
});

test("paste keeps what was cut while the pasted files were still moving", async (t) => {
  const { paste } = await import("../../../src/solutionExplorer/commands/clipboardCommands.js");
  const { getClipboard, setClipboard } = await import("../../../src/solutionExplorer/tree/treeClipboard.js");
  const { FolderTreeItem } = await import("../../../src/solutionExplorer/tree/treeItems.js");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cse-paste-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (name: string) => {
    fs.writeFileSync(path.join(root, name), "");
    return { kind: "file" as const, name, uri: { fsPath: path.join(root, name) } as never };
  };
  const folder = Object.assign(Object.create(FolderTreeItem.prototype), {
    entry: { uri: { fsPath: path.join(root, "target") } },
  });

  // The move of the first paste is still running when the second file is cut.
  let finish!: () => void;
  const moving = new Promise<void>((resolve) => (finish = resolve));
  vscode.workspace.fs.rename = () => moving;
  setClipboard([file("first.cs")], "cut");
  const pasting = paste(folder, { refresh: () => {} } as never);
  setClipboard([file("second.cs")], "cut");
  finish();
  await pasting;

  assert.equal(getClipboard()?.entries[0].name, "second.cs");
});
