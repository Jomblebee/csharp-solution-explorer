// NuGet packages: the manager panel and the commands in the tree, against a feed in the workspace
// (see fakeNuget.ts). What counts is what `dotnet` leaves in the project and props files.

import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import type { Area, TestContext } from "../area.js";
import { waitFor } from "../cdp.js";
import { fakeNugetExtension, PACKAGE, writeFeed } from "../fakeNuget.js";
import type { Changes } from "../files.js";
import { Webview } from "../webview.js";
import type { StartOptions } from "../vscode.js";

// `dotnet` puts a new ItemGroup directly behind the last group and leaves the blank line before </Project>.
const project = (reference = ""): string =>
  `<Project Sdk="Microsoft.NET.Sdk">\n\n  <!-- keep me -->\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n${reference}\n</Project>\n`;
const reference = (version?: string): string =>
  `  <ItemGroup>\n    <PackageReference Include="${PACKAGE}"${version ? ` Version="${version}"` : ""} />\n  </ItemGroup>\n`;

/**
 * The extension reads the installed versions from obj/project.assets.json, which putting a check's
 * files back does not touch: checks that depend on those restore first.
 */
function restore(root: string, folder: string): void {
  execFileSync("dotnet", ["restore", path.join(root, `${folder}.slnx`)], { cwd: root, stdio: "pipe" });
}

/** A solution in `folder` with the given projects, restored, so their packages show in the tree. */
function options(folder: string, projects: Record<string, string>, files: Record<string, string> = {}): StartOptions {
  return {
    settings: { "csharpSolutionExplorer.solution": `${folder}/${folder}.slnx` },
    extraExtensions: [fakeNugetExtension()],
    prepare: (workspace) => {
      writeFeed(workspace);
      const root = path.join(workspace, folder);
      mkdirSync(root, { recursive: true });
      for (const [name, content] of Object.entries(projects)) {
        mkdirSync(path.join(root, name));
        writeFileSync(path.join(root, name, `${name}.csproj`), content);
      }
      for (const [name, content] of Object.entries(files)) {
        writeFileSync(path.join(root, name), content);
      }
      const entries = Object.keys(projects).map((name) => `  <Project Path="${name}/${name}.csproj" />\n`);
      writeFileSync(path.join(root, `${folder}.slnx`), `<Solution>\n${entries.join("")}</Solution>\n`);
      restore(root, folder);
    },
  };
}

async function openManager(t: TestContext, tab?: "Installed" | "Updates"): Promise<Webview> {
  await t.ui.menu([], "Manage NuGet Packages...");
  const view = new Webview(t.window);
  await view.see("Solution: ");
  if (tab) {
    await view.click("tab", `return [...doc.querySelectorAll("button.tab")].find((b) => b.textContent.startsWith("${tab}"));`);
  }
  return view;
}

/** Searches the test package and opens its details. */
async function select(view: Webview): Promise<void> {
  await view.fill("search", `return doc.querySelector('input[type="search"]');`, "uitest");
  await view.click("row", `return [...doc.querySelectorAll(".list .row")].find((row) => row.textContent.includes("${PACKAGE}"));`);
  await view.see("Install / Update");
}

/** The names of the ticked projects; undefined while no project is shown. */
function ticked(view: Webview): Promise<string[] | undefined> {
  return view.evaluate<string[]>(
    `const rows = [...doc.querySelectorAll(".project label")];
     return rows.length === 0 ? null : rows.filter((r) => r.querySelector("input").checked).map((r) => r.textContent);`,
  );
}

/** Ticks exactly these projects. */
async function check(view: Webview, ...names: string[]): Promise<void> {
  await waitFor(`the projects ${names.join(", ")} to be ticked`, async () => {
    const wrong = await view.evaluate<string>(
      `const rows = [...doc.querySelectorAll(".project label")];
       if (rows.length === 0) return null;
       const row = rows.find((r) => r.querySelector("input").checked !== args[0].includes(r.textContent));
       return row ? row.textContent : "";`,
      names,
    );
    if (wrong) {
      await view.click("project", `return [...doc.querySelectorAll(".project label")].find((r) => r.textContent === args[0]);`, wrong);
    }
    return wrong === "";
  });
}

/** `dotnet` writes the files it changes with the system's line endings: CRLF on Windows. */
function expectFiles(t: TestContext, changes: Changes): Promise<void> {
  const normalize = (_name: string, content: string): string => content.replaceAll("\r\n", "\n");
  return t.files.expectChanges(t.before, changes, { timeout: 60_000, normalize });
}

const A = "pkg/A/A.csproj";
const B = "pkg/B/B.csproj";

export const nuget: Area = {
  name: "nuget",
  open: () => options("pkg", { A: project(), B: project(reference("1.0.0")) }),
  checks: [
    {
      name: "Manager: install into the ticked projects, then remove from one",
      run: async (t) => {
        const view = await openManager(t);
        await select(view);
        // Only the project that has the package.
        assert.deepEqual(await ticked(view), ["B"]);
        await check(view, "A");
        await view.button("Install / Update");
        await expectFiles(t, { [A]: project(reference("2.0.0")) });
        await check(view, "A", "B");
        await view.button("Install / Update");
        await expectFiles(t, { [A]: project(reference("2.0.0")), [B]: project(reference("2.0.0")) });
        await check(view, "B");
        await view.button("Uninstall");
        // `dotnet remove` takes the emptied ItemGroup with it.
        await expectFiles(t, { [A]: project(reference("2.0.0")), [B]: project() });
      },
    },
    {
      name: "Manager: Update all raises only the outdated reference",
      run: async (t) => {
        restore(t.files.path("pkg"), "pkg");
        const view = await openManager(t, "Updates");
        await view.button("Update all (1)");
        await expectFiles(t, { [B]: project(reference("2.0.0")) });
      },
    },
    {
      name: "Tree: Add Package with a chosen version",
      run: async (t) => {
        await t.ui.menu(["A"], "Add Package...");
        await t.ui.input("Search nuget.org for a package", "uitest", false);
        await t.ui.pick(PACKAGE);
        await t.ui.pick("1.0.0");
        await expectFiles(t, { [A]: project(reference("1.0.0")) });
      },
    },
    {
      name: "Tree: Update Package and Remove Package; cancelling removes nothing",
      run: async (t) => {
        restore(t.files.path("pkg"), "pkg");
        const node = ["B", "Dependencies", "Packages", PACKAGE];
        await t.ui.menu(node, "Remove Package");
        await t.ui.dialog(`Remove the package '${PACKAGE}' from the project?`, "Cancel");
        await t.files.expectChanges(t.before, {});
        await t.ui.menu(node, "Update Package...");
        await t.ui.pick("2.0.0");
        await expectFiles(t, { [B]: project(reference("2.0.0")) });
        // The file changes before `dotnet` is done; the tree is refreshed afterwards.
        await t.window.see(
          {
            text: "the new version in the tree",
            script: `return all(document).find((e) => e.matches('.monaco-list[aria-label="Solution Explorer"] .monaco-list-row') && e.textContent.includes("2.0.0"));`,
          },
          60_000,
        );
        await t.ui.settleTree();
        await t.ui.menu(node, "Remove Package");
        await t.ui.dialog(`Remove the package '${PACKAGE}' from the project?`, "Remove");
        await expectFiles(t, { [B]: project() });
        assert.ok(t.files.exists(B));
      },
    },
  ],
};

const PROPS = "central/Directory.Packages.props";
const OTHER = `    <PackageVersion Include="Other.Package" Version="3.0.0" />\n`;
const props = (versions = ""): string =>
  `<Project>\n  <PropertyGroup>\n    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n  <ItemGroup>\n${OTHER}${versions}  </ItemGroup>\n</Project>\n`;

export const nugetCentral: Area = {
  name: "nuget-central",
  open: () => options("central", { C: project() }, { "Directory.Packages.props": props() }),
  checks: [
    {
      name: "Manager does not write under central package management",
      run: async (t) => {
        const view = await openManager(t);
        await view.see("Central Package Management");
        await select(view);
        await check(view, "C");
        assert.ok(
          await view.evaluate<boolean>(
            `const buttons = [...doc.querySelectorAll(".controls button")];
             return buttons.length === 2 && buttons.every((b) => b.disabled) ? true : null;`,
          ),
        );
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "Tree: Add Package puts the version into Directory.Packages.props",
      run: async (t) => {
        await t.ui.menu(["C"], "Add Package...");
        await t.ui.input("Search nuget.org for a package", "uitest", false);
        await t.ui.pick(PACKAGE);
        await t.ui.pick("1.0.0");
        await expectFiles(t, {
          "central/C/C.csproj": project(reference()),
          // `dotnet` rewrites this file without the final newline.
          [PROPS]: props(`    <PackageVersion Include="${PACKAGE}" Version="1.0.0" />\n`).trimEnd(),
        });
      },
    },
  ],
};
