// Projects in a .slnx: rename, delete, remove from the solution, project references.

import assert from "node:assert";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { trashSkip, type Area, type TestContext } from "../area.js";
import { replaced, type Changes } from "../files.js";

const DOMAIN = "src/TaskFlow.Domain";
const APPLICATION = "src/TaskFlow.Application/TaskFlow.Application.csproj";
const INFRASTRUCTURE = "src/TaskFlow.Infrastructure/TaskFlow.Infrastructure.csproj";
const SOLUTION = "TaskFlow.slnx";
const domain = ["src", "TaskFlow.Domain"];

const plainProject = `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n`;

/** The changes of moving everything below `from` to `to`. */
function moved(t: TestContext, from: string, to: string, rename: (name: string) => string = (name) => name): Changes {
  const changes: Changes = {};
  for (const [name, content] of t.before) {
    if (name.startsWith(`${from}/`)) {
      changes[name] = null;
      changes[`${to}/${rename(name.slice(from.length + 1))}`] = content;
    }
  }
  return changes;
}

/** The changes of removing everything below `folder`. */
function removed(t: TestContext, folder: string): Changes {
  return Object.fromEntries([...t.before.keys()].filter((name) => name.startsWith(`${folder}/`)).map((name) => [name, null]));
}

export const projects: Area = {
  name: "projects",
  open: () => ({
    // Two projects in one folder, which is allowed (if unusual) and common at a repository's root. In
    // "Pair" one of them has the folder's name, and a plain folder holds a third project.
    prepare: (workspace) => {
      mkdirSync(path.join(workspace, "tools"));
      writeFileSync(path.join(workspace, "tools", "One.csproj"), plainProject);
      writeFileSync(path.join(workspace, "tools", "Two.csproj"), plainProject);
      mkdirSync(path.join(workspace, "Pair", "Samples", "Demo"), { recursive: true });
      writeFileSync(path.join(workspace, "Pair", "Pair.csproj"), plainProject);
      writeFileSync(
        path.join(workspace, "Pair", "Other.csproj"),
        replaced(plainProject, "</Project>", `  <ItemGroup>\n    <ProjectReference Include="Pair.csproj" />\n  </ItemGroup>\n</Project>`),
      );
      writeFileSync(path.join(workspace, "Pair", "Samples", "Demo", "Demo.csproj"), plainProject);
      const file = path.join(workspace, SOLUTION);
      writeFileSync(
        file,
        replaced(
          readFileSync(file, "utf8"),
          "</Solution>",
          `${["tools/One", "tools/Two", "Pair/Pair", "Pair/Other"].map((name) => `  <Project Path="${name}.csproj" />\n`).join("")}</Solution>`,
        ),
      );
    },
  }),
  checks: [
    {
      name: "Rename project moves its folder and project file and updates the solution and the references",
      run: async (t) => {
        const solution = t.files.read(SOLUTION);
        const reference = "TaskFlow.Domain\\TaskFlow.Domain.csproj";
        const referencing = [...t.before].filter(([name, content]) => name.endsWith(".csproj") && content.includes(reference));
        assert.ok(referencing.length > 1);
        await t.ui.menu(domain, "Rename...");
        await t.ui.input("New name", "TaskFlow.Core");
        const rename: Changes = {
          ...moved(t, DOMAIN, "src/TaskFlow.Core", (name) => name.replace("TaskFlow.Domain.csproj", "TaskFlow.Core.csproj")),
          [SOLUTION]: replaced(solution, "src/TaskFlow.Domain/TaskFlow.Domain.csproj", "src/TaskFlow.Core/TaskFlow.Core.csproj"),
          ...Object.fromEntries(
            referencing.map(([name, content]) => [name, replaced(content, reference, "TaskFlow.Core\\TaskFlow.Core.csproj")]),
          ),
        };
        await t.files.expectChanges(t.before, rename);
      },
    },
    {
      name: "Rename project to a sibling folder's name changes nothing",
      run: async (t) => {
        await t.ui.menu(domain, "Rename...");
        await t.ui.input("New name", "TaskFlow.Application");
        await t.ui.notification("'TaskFlow.Application' already exists");
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "Rename project in a shared folder renames only its file",
      run: async (t) => {
        const solution = t.files.read(SOLUTION);
        const pair = t.files.read("Pair/Pair.csproj");
        const other = t.files.read("Pair/Other.csproj");
        await t.ui.menu(["Pair"], "Rename...");
        await t.ui.input("New name", "Duo");
        await t.files.expectChanges(t.before, {
          "Pair/Pair.csproj": null,
          "Pair/Duo.csproj": pair,
          "Pair/Other.csproj": replaced(other, "Pair.csproj", "Duo.csproj"),
          [SOLUTION]: replaced(solution, "Pair/Pair.csproj", "Pair/Duo.csproj"),
        });
        await t.ui.notification("Only the project file was renamed");
      },
    },
    {
      name: "Delete a folder with a project in it names the project; Cancel keeps everything",
      run: async (t) => {
        await t.ui.menu(["Pair", "Samples"], "Delete");
        await t.window.see({ text: "Entries of deleted projects stay in the solution.", selector: ".monaco-dialog-box" });
        await t.ui.dialog("It contains: Demo/Demo.csproj.", "Cancel");
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "Add Project Reference writes the reference; cancelling writes nothing",
      run: async (t) => {
        const content = t.files.read(INFRASTRUCTURE);
        await t.ui.menu(["src", "TaskFlow.Infrastructure"], "Add Project Reference...");
        await t.ui.pick("TaskFlow.Domain");
        await t.ui.closeQuickInput();
        await t.files.expectChanges(t.before, {});
        await t.ui.menu(["src", "TaskFlow.Infrastructure"], "Add Project Reference...");
        await t.ui.pick("TaskFlow.Domain");
        await t.ui.accept();
        const line = `<ProjectReference Include="..\\TaskFlow.Application\\TaskFlow.Application.csproj" />`;
        await t.files.expectChanges(t.before, {
          [INFRASTRUCTURE]: replaced(content, line, `${line}\n    <ProjectReference Include="..\\TaskFlow.Domain\\TaskFlow.Domain.csproj" />`),
        });
      },
    },
    {
      name: "Add Project Reference refuses a circle, names the way and still adds the others",
      run: async (t) => {
        const content = t.files.read(`${DOMAIN}/TaskFlow.Domain.csproj`);
        await t.ui.menu(domain, "Add Project Reference...");
        await t.ui.pick("TaskFlow.Infrastructure");
        await t.ui.pick("One");
        await t.ui.accept();
        await t.ui.notification("TaskFlow.Infrastructure → TaskFlow.Application → TaskFlow.Domain");
        await t.files.expectChanges(t.before, {
          [`${DOMAIN}/TaskFlow.Domain.csproj`]: replaced(
            content,
            "</Project>",
            `  <ItemGroup>\n    <ProjectReference Include="..\\..\\tools\\One.csproj" />\n  </ItemGroup>\n</Project>`,
          ),
        });
      },
    },
    {
      name: "Remove project reference drops it and its empty ItemGroup, only after confirmation",
      run: async (t) => {
        const content = t.files.read(APPLICATION);
        const node = ["src", "TaskFlow.Application", "Dependencies", "Projects", "TaskFlow.Domain"];
        await t.ui.menu(node, "Remove");
        await t.ui.dialog("Remove the reference to 'TaskFlow.Domain'?", "Cancel");
        await t.files.expectChanges(t.before, {});
        await t.ui.menu(node, "Remove");
        await t.ui.dialog("Remove the reference to 'TaskFlow.Domain'?", "Remove");
        await t.files.expectChanges(t.before, {
          [APPLICATION]: replaced(
            content,
            `  <ItemGroup>\n    <ProjectReference Include="..\\TaskFlow.Domain\\TaskFlow.Domain.csproj" />\n  </ItemGroup>\n`,
            "",
          ),
        });
      },
    },
    {
      name: "Remove from Solution keeps the files",
      run: async (t) => {
        const solution = t.files.read(SOLUTION);
        await t.ui.menu(domain, "Remove from Solution");
        await t.ui.dialog("Remove 'TaskFlow.Domain' from the solution?", "Cancel");
        await t.files.expectChanges(t.before, {});
        await t.ui.menu(domain, "Remove from Solution");
        await t.ui.dialog("Remove 'TaskFlow.Domain' from the solution?", "Remove");
        await t.files.expectChanges(t.before, {
          [SOLUTION]: replaced(solution, `    <Project Path="src/TaskFlow.Domain/TaskFlow.Domain.csproj" />\n`, ""),
        });
      },
    },
    {
      name: "Delete project: Cancel keeps it, Delete removes folder and solution entry",
      skip: trashSkip,
      run: async (t) => {
        const solution = t.files.read(SOLUTION);
        await t.ui.menu(domain, "Delete");
        await t.ui.dialog("Delete 'TaskFlow.Domain'?", "Cancel");
        await t.files.expectChanges(t.before, {});
        await t.ui.menu(domain, "Delete");
        await t.ui.dialog("Delete 'TaskFlow.Domain'?", "Delete");
        await t.files.expectChanges(t.before, {
          ...removed(t, DOMAIN),
          [`${DOMAIN}/`]: null,
          [SOLUTION]: replaced(solution, `    <Project Path="src/TaskFlow.Domain/TaskFlow.Domain.csproj" />\n`, ""),
        });
        assert.ok(!t.files.exists(DOMAIN));
      },
    },
    {
      name: "Delete project leaves a second project in the same folder alone",
      skip: trashSkip,
      run: async (t) => {
        const solution = t.files.read(SOLUTION);
        const entry = `  <Project Path="tools/One.csproj" />\n`;
        await t.ui.menu(["One"], "Delete");
        await t.ui.dialog("Delete 'One'?", "Delete");
        // Only the project file goes: the folder belongs to the other project too.
        await t.files.expectChanges(t.before, { "tools/One.csproj": null, [SOLUTION]: replaced(solution, entry, "") });
      },
    },
  ],
};
