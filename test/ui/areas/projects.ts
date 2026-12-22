// Projects in a .slnx: rename, delete, remove from the solution, project references.

import assert from "node:assert";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { knownBug, trashSkip, type Area, type TestContext } from "../area.js";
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
    // Two projects in one folder, which is allowed (if unusual) and common at a repository's root.
    prepare: (workspace) => {
      mkdirSync(path.join(workspace, "tools"));
      writeFileSync(path.join(workspace, "tools", "One.csproj"), plainProject);
      writeFileSync(path.join(workspace, "tools", "Two.csproj"), plainProject);
      const file = path.join(workspace, SOLUTION);
      writeFileSync(
        file,
        replaced(readFileSync(file, "utf8"), "</Solution>", `  <Project Path="tools/One.csproj" />\n  <Project Path="tools/Two.csproj" />\n</Solution>`),
      );
    },
  }),
  checks: [
    {
      name: "Rename project moves its folder and project file and updates the solution",
      run: async (t) => {
        const solution = t.files.read(SOLUTION);
        const application = t.files.read(APPLICATION);
        await t.ui.menu(domain, "Rename...");
        await t.ui.input("New name", "TaskFlow.Core");
        const rename: Changes = {
          ...moved(t, DOMAIN, "src/TaskFlow.Core", (name) => name.replace("TaskFlow.Domain.csproj", "TaskFlow.Core.csproj")),
          [SOLUTION]: replaced(solution, "src/TaskFlow.Domain/TaskFlow.Domain.csproj", "src/TaskFlow.Core/TaskFlow.Core.csproj"),
        };
        await knownBug(
          "Renaming a project leaves other projects' <ProjectReference> pointing at the old path (commands/renameDeleteCommands.ts:195)",
          () => t.files.expectChanges(t.before, rename),
          () =>
            t.files.expectChanges(t.before, {
              ...rename,
              [APPLICATION]: replaced(application, "..\\TaskFlow.Domain\\TaskFlow.Domain.csproj", "..\\TaskFlow.Core\\TaskFlow.Core.csproj"),
            }),
        );
      },
    },
    {
      name: "Rename project to a sibling folder's name fails without a half-done rename",
      run: async (t) => {
        const project = t.files.read(`${DOMAIN}/TaskFlow.Domain.csproj`);
        await t.ui.menu(domain, "Rename...");
        await t.ui.input("New name", "TaskFlow.Application");
        await t.ui.notification("automatic rollback also failed");
        await knownBug(
          "A failed project rename is not rolled back: the .csproj keeps the new name while the solution has the old one (commands/renameDeleteCommands.ts:223 sets newRootDir before the rename that fails)",
          () =>
            t.files.expectChanges(t.before, {
              [`${DOMAIN}/TaskFlow.Domain.csproj`]: null,
              [`${DOMAIN}/TaskFlow.Application.csproj`]: project,
            }),
          () => t.files.expectChanges(t.before, {}),
        );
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
        await t.window.key("Enter", { text: false });
        const line = `<ProjectReference Include="..\\TaskFlow.Application\\TaskFlow.Application.csproj" />`;
        await t.files.expectChanges(t.before, {
          [INFRASTRUCTURE]: replaced(content, line, `${line}\n    <ProjectReference Include="..\\TaskFlow.Domain\\TaskFlow.Domain.csproj" />`),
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
