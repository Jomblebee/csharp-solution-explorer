// Files and folders in the Solution Explorer: new, rename, delete, drag and drop, cut, copy, paste.

import assert from "node:assert";
import { readdirSync } from "node:fs";
import { knownBug, trashSkip, type Area, type TestContext } from "../area.js";
import { replaced } from "../files.js";

const DOMAIN = "src/TaskFlow.Domain";
const domain = ["src", "TaskFlow.Domain"];

const template = (kind: string, namespace: string, name: string): string =>
  `namespace ${namespace};\n\npublic ${kind} ${name}\n{\n    \n}\n`;

/** The extension trashes what it deletes; the macOS test copy puts that into the run folder. */
async function expectTrashed(t: TestContext, name: string): Promise<void> {
  if (process.platform === "darwin" && t.session.trash) {
    assert.ok(readdirSync(t.session.trash).some((entry) => entry.endsWith(`-${name}`)), `${name} is not in the test's trash`);
  }
}

export const tree: Area = {
  name: "tree",
  open: () => ({}),
  checks: [
    {
      name: "New Class writes the file with the folder's namespace",
      run: async (t) => {
        await t.ui.menu([...domain, "Enums"], "New Item", "New Class...");
        await t.ui.input("Class name", "Color");
        await t.files.expectChanges(t.before, { [`${DOMAIN}/Enums/Color.cs`]: template("class", "TaskFlow.Domain.Enums", "Color") });
        await t.window.see({ text: "Color.cs", selector: ".tabs-container .tab" });
      },
    },
    {
      name: "New Class refuses a taken name and an invalid one",
      run: async (t) => {
        await t.ui.menu([...domain, "Enums"], "New Item", "New Class...");
        await t.ui.input("Class name", "Priority", false);
        await t.ui.expectInvalid("already exists");
        await t.ui.menu([...domain, "Enums"], "New Item", "New Class...");
        await t.ui.input("Class name", "9 lives", false);
        await t.ui.expectInvalid("valid C# identifier");
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "New Folder, then an interface in it",
      run: async (t) => {
        await t.ui.menu(domain, "New Item", "New Folder...");
        await t.ui.input("Folder name", "Money");
        await t.files.expectChanges(t.before, { [`${DOMAIN}/Money/`]: "" });
        await t.ui.menu([...domain, "Money"], "New Item", "New Interface...");
        await t.ui.input("Interface name", "ICurrency");
        await t.files.expectChanges(t.before, {
          [`${DOMAIN}/Money/`]: "",
          [`${DOMAIN}/Money/ICurrency.cs`]: template("interface", "TaskFlow.Domain.Money", "ICurrency"),
        });
      },
    },
    {
      name: "New Folder refuses a taken name",
      run: async (t) => {
        await t.ui.menu(domain, "New Item", "New Folder...");
        await t.ui.input("Folder name", "Enums", false);
        await t.ui.expectInvalid("already exists");
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "New Class uses the project's RootNamespace",
      run: async (t) => {
        const project = `${DOMAIN}/TaskFlow.Domain.csproj`;
        t.files.write(project, replaced(t.files.read(project), "</Nullable>", "</Nullable>\n    <RootNamespace>Acme.Core</RootNamespace>"));
        const before = t.files.snapshot();
        await t.ui.menu([...domain, "Enums"], "New Item", "New Class...");
        await t.ui.input("Class name", "Shade");
        const file = `${DOMAIN}/Enums/Shade.cs`;
        const expect = (namespace: string) => t.files.expectChanges(before, { [file]: template("class", namespace, "Shade") });
        await knownBug(
          "New items ignore <RootNamespace> (commands/newItemCommands.ts:110)",
          () => expect("TaskFlow.Domain.Enums"),
          () => expect("Acme.Core.Enums"),
        );
      },
    },
    {
      name: "Rename file only: keeps the extension and the content",
      run: async (t) => {
        const content = t.files.read(`${DOMAIN}/Enums/Priority.cs`);
        await t.ui.menu([...domain, "Enums", "Priority.cs"], "Rename...");
        await t.ui.input("New name", "Urgency");
        await t.ui.dialog("Also rename the type", "Only the File");
        await t.files.expectChanges(t.before, { [`${DOMAIN}/Enums/Priority.cs`]: null, [`${DOMAIN}/Enums/Urgency.cs`]: content });
      },
    },
    {
      name: "Rename file: cancelling the type question changes nothing",
      run: async (t) => {
        await t.ui.menu([...domain, "Enums", "Priority.cs"], "Rename...");
        await t.ui.input("New name", "Urgency.cs");
        await t.ui.dialog("Also rename the type", "Escape");
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "Rename file onto an existing one overwrites nothing",
      run: async (t) => {
        await t.ui.menu([...domain, "Enums", "Priority.cs"], "Rename...");
        await t.ui.input("New name", "AppTaskStatus.cs");
        await t.ui.dialog("Also rename the type", "Only the File");
        await t.ui.notification("Priority.cs");
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "Delete file: Cancel keeps it, Delete trashes it",
      skip: trashSkip,
      run: async (t) => {
        await t.ui.menu([...domain, "Enums", "Priority.cs"], "Delete");
        await t.ui.dialog("Delete 'Priority.cs'?", "Cancel");
        await t.files.expectChanges(t.before, {});
        await t.ui.menu([...domain, "Enums", "Priority.cs"], "Delete");
        await t.ui.dialog("Delete 'Priority.cs'?", "Delete");
        await t.files.expectChanges(t.before, { [`${DOMAIN}/Enums/Priority.cs`]: null });
        await expectTrashed(t, "Priority.cs");
      },
    },
    {
      name: "Delete folder removes it and only it",
      skip: trashSkip,
      run: async (t) => {
        await t.ui.menu([...domain, "Enums"], "Delete");
        await t.ui.dialog("Delete 'Enums'?", "Delete");
        await t.files.expectChanges(t.before, {
          [`${DOMAIN}/Enums/`]: null,
          [`${DOMAIN}/Enums/AppTaskStatus.cs`]: null,
          [`${DOMAIN}/Enums/Priority.cs`]: null,
        });
        await expectTrashed(t, "Enums");
      },
    },
    {
      name: "Drag and drop moves a file after confirmation, not when cancelled",
      run: async (t) => {
        const content = t.files.read(`${DOMAIN}/Enums/Priority.cs`);
        const question = "Move 'Priority.cs' into 'Entities'?";
        const drag = () =>
          t.ui.drag(() => t.ui.node(...domain, "Enums", "Priority.cs"), () => t.ui.node(...domain, "Entities"), question);
        await drag();
        await t.ui.dialog(question, "Cancel");
        await t.files.expectChanges(t.before, {});
        await drag();
        await t.ui.dialog(question, "Move");
        await t.files.expectChanges(t.before, { [`${DOMAIN}/Enums/Priority.cs`]: null, [`${DOMAIN}/Entities/Priority.cs`]: content });
      },
    },
    {
      name: "Cut and paste moves; onto a taken name it reports and keeps both",
      run: async (t) => {
        const content = t.files.read(`${DOMAIN}/Enums/Priority.cs`);
        await t.ui.menu([...domain, "Enums", "Priority.cs"], "Cut");
        await t.ui.menu([...domain, "Entities"], "Paste");
        await t.files.expectChanges(t.before, { [`${DOMAIN}/Enums/Priority.cs`]: null, [`${DOMAIN}/Entities/Priority.cs`]: content });
        t.files.write(`${DOMAIN}/Enums/Priority.cs`, "// another one\n");
        await t.ui.command("C# Solution Explorer: Refresh");
        const before = t.files.snapshot();
        await t.ui.menu([...domain, "Enums", "Priority.cs"], "Cut");
        await t.ui.menu([...domain, "Entities"], "Paste");
        await t.ui.notification("could not be moved");
        await t.files.expectChanges(before, {});
      },
    },
    {
      name: "Copy and paste next to the original takes a copy name (not the system clipboard)",
      run: async (t) => {
        const content = t.files.read(`${DOMAIN}/Enums/Priority.cs`);
        await t.ui.menu([...domain, "Enums", "Priority.cs"], "Copy");
        await t.ui.menu([...domain, "Enums"], "Paste");
        await t.files.expectChanges(t.before, { [`${DOMAIN}/Enums/Priority copy.cs`]: content });
      },
    },
  ],
};
