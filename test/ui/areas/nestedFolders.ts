// A .slnx as `dotnet` writes nested solution folders: flat <Folder> elements whose Name is the whole
// path ("/src/core/"), and projects with settings as child elements.

import assert from "node:assert";
import { writeFileSync } from "node:fs";
import * as path from "node:path";
import { dotnetProjects, knownBug, type Area } from "../area.js";
import { replaced } from "../files.js";

const SOLUTION = "Paths.slnx";
const APPLICATION = "src/TaskFlow.Application/TaskFlow.Application.csproj";
const DOMAIN = "src/TaskFlow.Domain/TaskFlow.Domain.csproj";
const WEB = "src/TaskFlow.Web/TaskFlow.Web.csproj";
const INFRASTRUCTURE = "src/TaskFlow.Infrastructure/TaskFlow.Infrastructure.csproj";

const CORE = `  <Folder Name="/src/core/">\n    <Project Path="${DOMAIN}" />\n  </Folder>\n`;
const CONTENT = `<Solution>
  <Folder Name="/src/">
    <Project Path="${APPLICATION}" />
  </Folder>
${CORE}  <Project Path="${WEB}" />
  <Project Path="${INFRASTRUCTURE}">
    <Build Project="false" />
  </Project>
</Solution>
`;

export const nestedFolders: Area = {
  name: "nested-folders",
  open: () => ({
    settings: { "csharpSolutionExplorer.solution": SOLUTION },
    prepare: (workspace) => writeFileSync(path.join(workspace, SOLUTION), CONTENT),
  }),
  checks: [
    {
      name: "Rename a nested folder",
      run: async (t) => {
        await t.ui.menu(["src", "core"], "Rename...");
        await t.ui.input("New name", "base");
        // Nothing to wait for when nothing happens: a second action shows the first one is over.
        await t.ui.menu(["src"], "New Solution Folder...");
        await t.ui.closeQuickInput();
        await knownBug(
          "Renaming or deleting a nested .slnx folder silently does nothing: it is looked up by its last segment (parsers/slnxWriter.ts:250 and :277)",
          () => t.files.expectChanges(t.before, {}),
          () => t.files.expectChanges(t.before, { [SOLUTION]: replaced(CONTENT, '"/src/core/"', '"/src/base/"') }),
        );
      },
    },
    {
      name: "Delete a nested folder",
      run: async (t) => {
        await t.ui.menu(["src", "core"], "Delete");
        await t.ui.dialog("Delete 'core'?", "Delete");
        await t.ui.menu(["src"], "New Solution Folder...");
        await t.ui.closeQuickInput();
        await knownBug(
          "Renaming or deleting a nested .slnx folder silently does nothing: it is looked up by its last segment (parsers/slnxWriter.ts:250 and :277)",
          () => t.files.expectChanges(t.before, {}),
          () => t.files.expectChanges(t.before, { [SOLUTION]: replaced(CONTENT, CORE, "") }),
        );
      },
    },
    {
      name: "Rename a parent folder renames its subfolders' paths",
      run: async (t) => {
        await t.ui.menu(["src"], "Rename...");
        await t.ui.input("New name", "source");
        await t.files.changed(t.before, SOLUTION);
        await knownBug(
          "Renaming a .slnx folder leaves its subfolders under the old name (parsers/slnxWriter.ts:277)",
          () => t.files.expectChanges(t.before, { [SOLUTION]: replaced(CONTENT, '"/src/"', '"/source/"') }),
          () => t.files.expectChanges(t.before, { [SOLUTION]: replaced(replaced(CONTENT, '"/src/"', '"/source/"'), '"/src/core/"', '"/source/core/"') }),
        );
      },
    },
    {
      name: "Drag a project into a nested folder",
      run: async (t) => {
        await t.ui.drag(() => t.ui.node("TaskFlow.Web"), () => t.ui.node("src", "core"), "Move 'TaskFlow.Web' into 'core'?");
        await t.ui.dialog("Move 'TaskFlow.Web' into 'core'?", "Move");
        await t.files.changed(t.before, SOLUTION);
        const without = replaced(CONTENT, `  <Project Path="${WEB}" />\n`, "");
        await knownBug(
          "Dragging a project into a nested .slnx folder removes it from the solution (parsers/slnxWriter.ts:190)",
          () => t.files.expectChanges(t.before, { [SOLUTION]: without }),
          () => assert.ok(dotnetProjects(t.files.path(SOLUTION)).includes(WEB)),
        );
      },
    },
    {
      name: "Remove a project that has settings from the solution",
      run: async (t) => {
        await t.ui.menu(["TaskFlow.Infrastructure"], "Remove from Solution");
        await t.ui.dialog("Remove 'TaskFlow.Infrastructure' from the solution?", "Remove");
        const entry = `  <Project Path="${INFRASTRUCTURE}">\n    <Build Project="false" />\n  </Project>\n`;
        await t.files.expectChanges(t.before, { [SOLUTION]: replaced(CONTENT, entry, "") });
        assert.deepStrictEqual(dotnetProjects(t.files.path(SOLUTION)), [APPLICATION, DOMAIN, WEB].sort());
      },
    },
  ],
};
