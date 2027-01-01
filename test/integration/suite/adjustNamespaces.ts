// "Adjust Namespaces" and the question after moving C# files, on scratch files in the sample. The
// language server does the renaming, in the language of the machine.

import * as assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { test, waitFor } from "./harness";
import { openFile } from "./languageServer";
import { chooseSolution } from "./razorFeatures";
import { becomes, command, full, select } from "./nestedFiles";
import { rmSync, writeFileSync } from "../../shared/lockedFiles";

const read = (relative: string): string => readFileSync(full(relative), "utf8");

/** Writes `files` below `folder`, runs `body`, and removes the folder. */
async function withFiles(folder: string, files: Record<string, string>, body: () => Promise<void>): Promise<void> {
  await chooseSolution();
  await waitFor("the language server to finish loading", 200_000, async () => {
    const status = await vscode.commands.executeCommand<{ phase: string; activity?: string }>("csharpSolutionExplorer.internal.languageServerStatus");
    return status.phase === "running" && !status.activity ? true : undefined;
  });
  rmSync(full(folder), { recursive: true, force: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(full(`${folder}/${name}`)), { recursive: true });
    writeFileSync(full(`${folder}/${name}`), text);
  }
  // On Linux, VS Code can miss files in a folder that is this new.
  await vscode.commands.executeCommand("csharpSolutionExplorer.internal.filesCreated", Object.keys(files).map((name) => full(`${folder}/${name}`)));
  try {
    await vscode.commands.executeCommand("csharpSolutionExplorer.view.focus");
    await body();
  } finally {
    await Promise.all(vscode.workspace.textDocuments.filter((doc) => doc.isDirty).map((doc) => doc.save()));
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    rmSync(full(folder), { recursive: true, force: true });
  }
}

/** Presses the first button of every information message while `body` runs; `asked` gets the texts. */
async function answering(body: (asked: string[]) => Promise<void>): Promise<void> {
  const window = vscode.window as unknown as { showInformationMessage: (message: string, ...buttons: unknown[]) => Promise<unknown> };
  const original = window.showInformationMessage;
  const asked: string[] = [];
  window.showInformationMessage = (message, ...buttons) => (asked.push(message), Promise.resolve(buttons[0]));
  try {
    await body(asked);
  } finally {
    window.showInformationMessage = original;
  }
}

const DOMAIN = "src/TaskFlow.Domain/CseMove";

test("Namespaces: moving a class asks, then changes its namespace and the files that use it", 240_000, async () => {
  const user = (name: string): string =>
    `using TaskFlow.Domain.CseMove.Source;\n\nnamespace TaskFlow.Domain;\n\npublic class ${name}\n{\n    public CseMoved? One { get; set; }\n}\n`;
  await withFiles(
    DOMAIN,
    {
      "Source/CseMoved.cs": "namespace TaskFlow.Domain.CseMove.Source;\n\npublic class CseMoved { }\n",
      "Target/CseThere.cs": "namespace TaskFlow.Domain.CseMove.Target;\n\npublic class CseThere { }\n",
      "CseClosed.cs": user("CseClosed"),
      "CseDirty.cs": user("CseDirty"),
      "CseUser.razor": "@using TaskFlow.Domain.CseMove.Source\n<p>x</p>\n",
    },
    async () => {
      await answering(async (asked) => {
        await select(`${DOMAIN}/Source/CseMoved.cs`);
        await command("cut");
        await select(`${DOMAIN}/Target/CseThere.cs`);
        const dirty = await openFile(`${DOMAIN}/CseDirty.cs`);
        const edit = new vscode.WorkspaceEdit();
        edit.insert(dirty.uri, new vscode.Position(0, 0), "// work in progress\n");
        await vscode.workspace.applyEdit(edit);
        await select(`${DOMAIN}/Target/CseThere.cs`);
        await command("paste");
        await becomes(`${DOMAIN}/Target`, "CseMoved.cs,CseThere.cs");
        await waitFor("the namespace to follow the file", 60_000, () =>
          read(`${DOMAIN}/Target/CseMoved.cs`).includes("namespace TaskFlow.Domain.CseMove.Target;") &&
          read(`${DOMAIN}/CseClosed.cs`).includes("using TaskFlow.Domain.CseMove.Target;")
            ? true
            : undefined,
        ).catch((error: unknown) =>
          assert.fail(`${String(error)}\nAsked: ${asked.join(" | ")}\n${read(`${DOMAIN}/Target/CseMoved.cs`)}${read(`${DOMAIN}/CseClosed.cs`)}`),
        );
        assert.deepEqual(asked, [
          "Change the namespace of 'CseMoved.cs' from 'TaskFlow.Domain.CseMove.Source' to 'TaskFlow.Domain.CseMove.Target', and update the references?",
        ]);
        await waitFor("the @using to follow", 30_000, () =>
          read(`${DOMAIN}/CseUser.razor`).startsWith("@using TaskFlow.Domain.CseMove.Target") ? true : undefined,
        );
        assert.match(dirty.getText(), /^\/\/ work in progress\r?\nusing TaskFlow\.Domain\.CseMove\.Target;/);
        assert.equal(read(`${DOMAIN}/CseDirty.cs`), user("CseDirty"), "the user's unsaved file was saved");
      });
    },
  );
});

test("Namespaces: moving a Razor component changes the namespace of its .razor.cs", 240_000, async () => {
  const folder = "src/TaskFlow.Web/CseMove";
  const component = (name: string, namespace: string): Record<string, string> => ({
    [`${namespace}/${name}.razor`]: "<p>@Text</p>\n",
    [`${namespace}/${name}.razor.cs`]: `namespace TaskFlow.Web.CseMove.${namespace};\n\npublic partial class ${name}\n{\n    private string Text => "";\n}\n`,
  });
  await withFiles(folder, { ...component("CseBadge", "Source"), ...component("CseThere", "Target") }, async () => {
    await answering(async (asked) => {
      await select(`${folder}/Source/CseBadge.razor`);
      await command("cut");
      await select(`${folder}/Target/CseThere.razor`);
      await command("paste");
      await waitFor("the namespace to follow the component", 60_000, () => {
        const file = `${folder}/Target/CseBadge.razor.cs`;
        return read(file).includes("namespace TaskFlow.Web.CseMove.Target;") ? true : undefined;
      }).catch((error: unknown) => assert.fail(`${String(error)}\nAsked: ${asked.join(" | ")}`));
      assert.equal(asked.length, 1);
    });
  });
});

test("Namespaces: Adjust Namespaces on a folder lists what does not match and changes what is picked", 240_000, async () => {
  const folder = "src/TaskFlow.Domain/CseAdjust";
  const type = (name: string, namespace: string): string => `namespace ${namespace}\n{\n    public class ${name} { }\n}\n`;
  await withFiles(
    folder,
    {
      "CseRight.cs": type("CseRight", "TaskFlow.Domain.CseAdjust"),
      "CseWrong.cs": type("CseWrong", "Somewhere.Else"),
      "Deep/CseKept.cs": type("CseKept", "Somewhere.Else"),
    },
    async () => {
      const window = vscode.window as unknown as { showQuickPick: (items: { label: string; description: string }[]) => Promise<unknown> };
      const original = window.showQuickPick;
      let listed: string[] = [];
      window.showQuickPick = (items) => {
        listed = items.map(({ label, description }) => `${path.posix.basename(label.replaceAll("\\", "/"))}: ${description}`).sort();
        return Promise.resolve(items.filter(({ label }) => label.includes("CseWrong")));
      };
      try {
        await answering(async (asked) => {
          await waitFor("both files to be listed", 60_000, async () => {
            await vscode.commands.executeCommand("csharpSolutionExplorer.adjustNamespaces", vscode.Uri.file(full(folder)));
            return listed.length >= 2 || read(`${folder}/CseWrong.cs`).includes("TaskFlow") ? true : undefined;
          }).catch((error: unknown) => assert.fail(`${String(error)}\nListed: ${listed.join(" | ")}\nSaid: ${[...new Set(asked)].join(" | ")}`));
        });
      } finally {
        window.showQuickPick = original;
      }
      assert.deepEqual(listed, [
        "CseKept.cs: Somewhere.Else → TaskFlow.Domain.CseAdjust.Deep",
        "CseWrong.cs: Somewhere.Else → TaskFlow.Domain.CseAdjust",
      ]);
      assert.match(read(`${folder}/CseWrong.cs`), /^namespace TaskFlow\.Domain\.CseAdjust\r?\n/);
      assert.match(read(`${folder}/Deep/CseKept.cs`), /^namespace Somewhere\.Else/);
    },
  );
});
