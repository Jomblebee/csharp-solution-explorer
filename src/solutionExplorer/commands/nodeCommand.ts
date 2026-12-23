import * as vscode from "vscode";

export const TREE_RELOADING_MESSAGE =
  "C# Solution Explorer: the tree was reloading, so nothing was done. Please try again.";

/**
 * Registers a command of the Solution Explorer's context menu.
 *
 * VS Code forgets all nodes when the tree is reloaded, until it has asked for them again. A menu that
 * is open meanwhile still works, but the command gets `undefined` instead of the clicked node. It must
 * then do nothing: the handlers fall back to the selection, which can be a different node (Delete on
 * a file would offer to delete the selected folder). That fallback is for keybindings and the
 * command palette only, which pass no argument at all.
 */
export function registerNodeCommand<A extends unknown[]>(id: string, run: (...args: A) => unknown): vscode.Disposable {
  return vscode.commands.registerCommand(id, (...args: unknown[]) => {
    const [clicked, selected] = args;
    if (args.length > 0 && (clicked === undefined || (Array.isArray(selected) && selected.includes(undefined)))) {
      void vscode.window.showWarningMessage(TREE_RELOADING_MESSAGE);
      return undefined;
    }
    return run(...(args as A));
  });
}
