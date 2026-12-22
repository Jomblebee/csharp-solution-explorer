// The solution file itself, once per format: solution folders, drag and drop, existing and new
// projects. `dotnet sln list` checks that .NET still reads what was written.

import assert from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { dotnetProjects, knownBug, type Area, type TestContext } from "../area.js";
import type { Normalize } from "../files.js";

type Format = "slnx" | "sln";

const GUID = /\{[0-9A-Fa-f]{8}-[0-9A-Fa-f-]{27}\}/g;

/**
 * For a .sln: compares lines without BOM, indentation and blank lines (each has its own check
 * below) and writes every GUID that was not there before as {NEW}.
 */
function meaning(before: string): Normalize {
  const known = new Set(before.match(GUID));
  return (name, content) =>
    name.endsWith(".sln")
      ? content
          .replace(/^\uFEFF/, "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line !== "")
          .join("\n")
          .replace(GUID, (guid) => (known.has(guid) ? guid : "{NEW}"))
      : content;
}

/** The lines of a solution text, to edit by what they contain. */
function edit(text: string, change: (lines: string[]) => string[]): string {
  return change(text.split(/\r?\n/)).join(text.includes("\r\n") ? "\r\n" : "\n");
}

const before = (lines: string[], marker: string, ...added: string[]): string[] => {
  const index = lines.findIndex((line) => line.trim() === marker);
  assert.ok(index >= 0, `no line ${marker}`);
  return [...lines.slice(0, index), ...added, ...lines.slice(index)];
};

const SRC = "{B1000001-0001-4000-8000-000000000001}";
const TESTS = "{B1000002-0002-4000-8000-000000000002}";
const WEB = "{A1000004-0004-4000-8000-000000000004}";
const WEB_PATH = "src/TaskFlow.Web/TaskFlow.Web.csproj";
const CONFIGURATIONS = ["Debug|Any CPU", "Debug|x64", "Debug|x86", "Release|Any CPU", "Release|x64", "Release|x86"];

export function solution(format: Format): Area {
  const SOLUTION = `TaskFlow.${format}`;
  const sln = format === "sln";

  /** Waits for exactly this content of the solution file, then asks .NET to read it. */
  async function expectSolution(t: TestContext, content: string, listed?: string[]): Promise<void> {
    await t.files.expectChanges(t.before, { [SOLUTION]: content }, { normalize: meaning(t.before.get(SOLUTION) ?? "") });
    const projects = dotnetProjects(t.files.path(SOLUTION));
    if (listed) {
      assert.deepStrictEqual(projects, [...listed].sort());
    }
  }

  const all = (t: TestContext): string[] => dotnetProjects(t.files.path(SOLUTION));

  return {
    name: `solution-${format}`,
    open: () => ({
      settings: { "csharpSolutionExplorer.solution": SOLUTION },
      prepare: (workspace) => {
        mkdirSync(path.join(workspace, "extra", "Extra"), { recursive: true });
        writeFileSync(
          path.join(workspace, "extra", "Extra", "Extra.csproj"),
          `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
        );
      },
    }),
    checks: [
      {
        name: "New Solution Folder at the root",
        run: async (t) => {
          const text = t.files.read(SOLUTION);
          const projects = all(t);
          await t.ui.menu([], "New Solution Folder...");
          await t.ui.input("Solution Folder name", "docs");
          await expectSolution(
            t,
            edit(text, (lines) =>
              sln
                ? before(lines, "Global", `Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "docs", "docs", "{00000000-0000-4000-8000-000000000000}"`, "EndProject")
                : before(lines, "</Solution>", `  <Folder Name="/docs/"></Folder>`),
            ),
            projects,
          );
        },
      },
      {
        name: "Rename solution folder",
        run: async (t) => {
          const text = t.files.read(SOLUTION);
          const projects = all(t);
          await t.ui.menu(["tests"], "Rename...");
          await t.ui.input("New name", "specs");
          await expectSolution(
            t,
            edit(text, (lines) =>
              lines.map((line) => (sln ? line.replace('= "tests", "tests",', '= "specs", "specs",') : line.replace('Name="/tests/"', 'Name="/specs/"'))),
            ),
            projects,
          );
        },
      },
      {
        name: "Delete solution folder removes it with its projects from the solution, not from disk",
        run: async (t) => {
          const text = t.files.read(SOLUTION);
          await t.ui.menu(["tests"], "Delete");
          await t.ui.dialog("Delete 'tests'?", "Cancel");
          await t.files.expectChanges(t.before, {});
          await t.ui.menu(["tests"], "Delete");
          await t.ui.dialog("Delete 'tests'?", "Delete");
          await expectSolution(
            t,
            edit(text, (lines) => {
              if (!sln) {
                const from = lines.indexOf('  <Folder Name="/tests/">');
                const to = lines.indexOf("  </Folder>", from);
                return [...lines.slice(0, from), ...lines.slice(to + 1)];
              }
              const nested = lines.filter((line) => line.trim().endsWith(`= ${TESTS}`)).map((line) => line.trim().split(" ")[0]);
              const gone = [TESTS, ...nested];
              let skipping = false;
              return lines.filter((line) => {
                if (line.startsWith("Project(") && gone.some((guid) => line.endsWith(`"${guid}"`))) {
                  skipping = true;
                }
                const keep = !skipping && !gone.some((guid) => line.trim().startsWith(`${guid}.`) || line.trim().startsWith(`${guid} =`));
                if (line.trim() === "EndProject") {
                  skipping = false;
                }
                return keep;
              });
            }),
            all(t).filter((project) => !project.startsWith("tests/")),
          );
        },
      },
      {
        name: "Drag a project into a solution folder; cancelling moves nothing",
        run: async (t) => {
          const text = t.files.read(SOLUTION);
          const projects = all(t);
          const drag = () =>
            t.ui.drag(() => t.ui.node("src", "TaskFlow.Web"), () => t.ui.node("tests"), "Move 'TaskFlow.Web' into 'tests'?");
          await drag();
          await t.ui.dialog("Move 'TaskFlow.Web' into 'tests'?", "Cancel");
          await t.files.expectChanges(t.before, {});
          await drag();
          await t.ui.dialog("Move 'TaskFlow.Web' into 'tests'?", "Move");
          const entry = `    <Project Path="${WEB_PATH}" />`;
          await expectSolution(
            t,
            edit(text, (lines) =>
              sln
                ? // The new relation goes to the end of the section.
                  lines.filter((line) => line.trim() !== `${WEB} = ${SRC}`).flatMap((line) => (line.includes("{AD94C585") && line.includes(`= ${TESTS}`) ? [line, `${WEB} = ${TESTS}`] : [line]))
                : before(lines.filter((line) => line !== entry), `<Project Path="tests/TaskFlow.Tests.TUnit/TaskFlow.Tests.TUnit.csproj" />`).flatMap(
                    (line) => (line.includes("TaskFlow.Tests.TUnit.csproj") ? [line, entry] : [line]),
                  ),
            ),
            projects,
          );
        },
      },
      {
        name: "Drag a project to the solution root",
        run: async (t) => {
          const text = t.files.read(SOLUTION);
          const projects = all(t);
          await t.ui.drag(() => t.ui.node("src", "TaskFlow.Web"), () => t.ui.node(), "Move 'TaskFlow.Web' to the solution root?");
          await t.ui.dialog("Move 'TaskFlow.Web' to the solution root?", "Move");
          const entry = `    <Project Path="${WEB_PATH}" />`;
          await expectSolution(
            t,
            edit(text, (lines) =>
              sln
                ? lines.filter((line) => line.trim() !== `${WEB} = ${SRC}`)
                : before(lines.filter((line) => line !== entry), "</Solution>", `  <Project Path="${WEB_PATH}" />`),
            ),
            projects,
          );
        },
      },
      {
        name: "Drag a solution folder into another keeps every project readable",
        run: async (t) => {
          const projects = all(t);
          const text = t.files.read(SOLUTION);
          await t.ui.drag(() => t.ui.node("tests"), () => t.ui.node("src"), "Move 'tests' into 'src'?");
          await t.ui.dialog("Move 'tests' into 'src'?", "Move");
          if (sln) {
            await expectSolution(t, edit(text, (lines) => before(lines, "{AD94C585-8C16-456A-B325-EE953E4F92EE} = {B1000002-0002-4000-8000-000000000002}").flatMap(
              (line) => (line.includes(`= ${TESTS}`) && line.includes("{AD94C585") ? [line, `${TESTS} = ${SRC}`] : [line]),
            )), projects);
            return;
          }
          await t.files.changed(t.before, SOLUTION);
          await knownBug(
            ".slnx folders are nested as XML elements, which .NET ignores: every project in the moved folder drops out of the solution (parsers/slnxWriter.ts:229)",
            () => assert.deepStrictEqual(all(t), projects.filter((project) => !project.startsWith("tests/"))),
            () => assert.deepStrictEqual(all(t), projects),
          );
        },
      },
      {
        name: "Add Existing Project; adding it again changes nothing",
        run: async (t) => {
          const text = t.files.read(SOLUTION);
          const projects = all(t);
          const add = async () => {
            await t.ui.menu([], "Add Existing Project...");
            await t.ui.input("", t.files.path("extra/Extra/Extra.csproj"));
          };
          await add();
          const expected = edit(text, (lines) => {
            if (!sln) {
              return before(lines, "</Solution>", `  <Project Path="extra/Extra/Extra.csproj" />`);
            }
            const withProject = before(lines, "Global", `Project("{00000000-0000-4000-8000-000000000000}") = "Extra", "extra/Extra/Extra.csproj", "{00000000-0000-4000-8000-000000000000}"`, "EndProject");
            const section = withProject.findIndex((line) => line.includes("GlobalSection(ProjectConfigurationPlatforms)"));
            const end = withProject.findIndex((line, index) => index > section && line.trim() === "EndGlobalSection");
            const added = CONFIGURATIONS.flatMap((c) => ["ActiveCfg", "Build.0"].map((key) => `{00000000-0000-4000-8000-000000000000}.${c}.${key} = ${c}`));
            return [...withProject.slice(0, end), ...added, ...withProject.slice(end)];
          });
          // The path is written with "/", unlike Visual Studio's entries; .NET reads both.
          await expectSolution(t, expected, [...projects, "extra/Extra/Extra.csproj"]);
          const after = t.files.snapshot();
          await add();
          await t.ui.notification("already part of this solution");
          await t.files.expectChanges(after, {});
        },
      },
      ...(sln
        ? [
            {
              name: "Writing a .sln keeps its byte order mark",
              run: async (t: TestContext) => {
                assert.ok(t.files.read(SOLUTION).startsWith("\uFEFF"));
                await t.ui.menu([], "New Solution Folder...");
                await t.ui.input("Solution Folder name", "docs");
                await t.files.changed(t.before, SOLUTION);
                await knownBug(
                  "Every change to a solution or project file drops its UTF-8 BOM (TextDecoder strips it, e.g. commands/solutionCommands.ts:50)",
                  () => assert.ok(!t.files.read(SOLUTION).startsWith("\uFEFF")),
                  () => assert.ok(t.files.read(SOLUTION).startsWith("\uFEFF")),
                );
              },
            },
            {
              name: "Nesting a folder keeps the .sln's indentation",
              run: async (t: TestContext) => {
                await t.ui.menu(["src"], "New Solution Folder...");
                await t.ui.input("Solution Folder name", "libs");
                await t.files.changed(t.before, SOLUTION);
                await knownBug(
                  "Adding a nesting to a .sln leaves a line of one tab and an unindented EndGlobalSection (parsers/slnWriter.ts:115)",
                  () => assert.match(t.files.read(SOLUTION), /\n\t\r?\n\t\{[^\n]*\r?\nEndGlobalSection/),
                  () => assert.match(t.files.read(SOLUTION), /\n\t\t\{[^\n]*\r?\n\tEndGlobalSection/),
                );
              },
            },
          ]
        : [
            {
              name: "New Project adds a class library to the solution",
              run: async (t: TestContext) => {
                const text = t.files.read(SOLUTION);
                const projects = all(t);
                await t.ui.menu([], "New Project...");
                await t.ui.pick("Class Library");
                await t.ui.input("Project name", "Newlib");
                await t.files.changed(t.before, SOLUTION, 60_000);
                assert.strictEqual(t.files.read(SOLUTION), edit(text, (lines) => before(lines, "</Solution>", `  <Project Path="Newlib/Newlib.csproj" />`)));
                assert.ok(t.files.exists("Newlib/Class1.cs"));
                assert.deepStrictEqual(all(t), [...projects, "Newlib/Newlib.csproj"].sort());
              },
            },
          ]),
    ],
  };
}
