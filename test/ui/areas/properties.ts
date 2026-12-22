// The Project Properties panel: what ends up in the .csproj when a value is changed there. The
// project has a byte order mark, CRLF line endings and comments, which must all survive.

import assert from "node:assert";
import { writeFileSync } from "node:fs";
import * as path from "node:path";
import { knownBug, type Area, type TestContext } from "../area.js";
import { waitFor } from "../cdp.js";
import { replaced } from "../files.js";
import { Webview } from "../webview.js";

const PROJECT = "src/TaskFlow.Domain/TaskFlow.Domain.csproj";
const BOM = "\uFEFF";

const CONTENT = `${BOM}<Project Sdk="Microsoft.NET.Sdk">

  <!-- keep me -->
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable> <!-- and me -->
    <Version>1.0.0</Version>
  </PropertyGroup>

  <PropertyGroup Condition="'$(Configuration)' == 'Release'">
    <NoWarn>CS1591</NoWarn>
  </PropertyGroup>

</Project>
`.replaceAll("\n", "\r\n");

/** Compares without the byte order mark, which has its own check. */
const noBom = (_name: string, content: string): string => content.replace(/^\uFEFF/, "");

const control = (tag: string): string =>
  `const row = [...doc.querySelectorAll(".field")].find((f) => f.querySelector(".field-key")?.textContent === "${tag}");
   return row?.querySelector("input[type=text], select, label.switch");`;

export async function openPanel(t: TestContext, project = "TaskFlow.Domain"): Promise<Webview> {
  await t.ui.menu(["src", project], "Properties");
  const view = new Webview(t.window);
  await view.see("Assembly name");
  // Until MSBuild has answered, the fields the project does not declare are locked.
  await view.see("the SDK resolves it to");
  await waitFor("the fields to unlock", () =>
    view.evaluate<boolean>(
      `const input = doc.querySelector('.switch input');
       return input ? !input.disabled : null;`,
    ),
  );
  return view;
}

const expect = (t: TestContext, content: string): Promise<void> => t.files.expectChanges(t.before, { [PROJECT]: content }, { normalize: noBom });

export const properties: Area = {
  name: "properties",
  open: () => ({ prepare: (workspace) => writeFileSync(path.join(workspace, PROJECT), CONTENT) }),
  checks: [
    {
      name: "A text value changes only that value",
      run: async (t) => {
        const view = await openPanel(t);
        await view.fill("Version", control("Version"), "2.1.0");
        await expect(t, replaced(CONTENT, "<Version>1.0.0<", "<Version>2.1.0<"));
      },
    },
    {
      name: "A choice keeps the comment on its line",
      run: async (t) => {
        const view = await openPanel(t);
        await view.select("Nullable", control("Nullable"), "disable");
        await expect(t, replaced(CONTENT, "<Nullable>enable<", "<Nullable>disable<"));
      },
    },
    {
      name: "A switch and a new text value are inserted, with XML escaped",
      run: async (t) => {
        const view = await openPanel(t);
        await view.click("TreatWarningsAsErrors", control("TreatWarningsAsErrors"));
        const added = replaced(CONTENT, "</Version>\r\n", "</Version>\r\n    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>\r\n");
        await expect(t, added);
        await view.fill("Description", control("Description"), "Tasks & <more>");
        await expect(
          t,
          replaced(added, "</TreatWarningsAsErrors>\r\n", "</TreatWarningsAsErrors>\r\n    <Description>Tasks &amp; &lt;more&gt;</Description>\r\n"),
        );
      },
    },
    {
      name: "Clear removes the declaration",
      run: async (t) => {
        const view = await openPanel(t);
        await view.button("Clear", `[...doc.querySelectorAll(".field")].find((f) => f.querySelector(".field-key")?.textContent === "Version")`);
        await expect(t, replaced(CONTENT, "    <Version>1.0.0</Version>\r\n", ""));
      },
    },
    {
      name: "Invalid and conditional values are refused, the file stays as it is",
      run: async (t) => {
        const view = await openPanel(t);
        await view.fill("TargetFrameworks", control("TargetFrameworks"), " ; ");
        await view.see("That value cannot be written to a project file.");
        await t.files.expectChanges(t.before, {});
        assert.ok(
          await view.evaluate<boolean>(`const e = (() => { ${control("NoWarn")} })(); return e?.disabled;`),
          "the conditional property must be locked",
        );
      },
    },
    {
      name: "A change made on disk while the panel is open survives the next edit",
      run: async (t) => {
        const view = await openPanel(t);
        const outside = replaced(CONTENT, "<!-- keep me -->", "<!-- edited elsewhere -->");
        t.files.write(PROJECT, outside);
        await view.see("changed outside this panel");
        await view.fill("Version", control("Version"), "3.0.0");
        await expect(t, replaced(outside, "<Version>1.0.0<", "<Version>3.0.0<"));
      },
    },
    {
      name: "A change keeps the byte order mark",
      run: async (t) => {
        const view = await openPanel(t);
        await view.fill("Version", control("Version"), "5.0.0");
        await t.files.changed(t.before, PROJECT);
        await knownBug(
          "Every change to a solution or project file drops its UTF-8 BOM (TextDecoder strips it, projectProperties/projectPropertiesService.ts:322)",
          () => assert.ok(!t.files.read(PROJECT).startsWith(BOM)),
          () => assert.ok(t.files.read(PROJECT).startsWith(BOM)),
        );
      },
    },
    // Last: VS Code keeps the document for a while after its tab is closed.
    {
      name: "With the project file open, a change is an unsaved edit until saved",
      run: async (t) => {
        const view = await openPanel(t);
        await view.button("Open project file");
        await t.window.see({ text: "TaskFlow.Domain.csproj", selector: ".tabs-container .tab.active" });
        await t.window.click({ text: "TaskFlow.Domain: Properties", selector: ".tabs-container .tab" });
        await view.fill("Version", control("Version"), "4.0.0");
        await t.window.see({ selector: ".tabs-container .tab.dirty" });
        await t.files.expectChanges(t.before, {});
        await t.ui.command("File: Save All");
        // VS Code saves the document with the byte order mark it opened it with.
        await t.files.expectChanges(t.before, { [PROJECT]: replaced(CONTENT, "<Version>1.0.0<", "<Version>4.0.0<") });
      },
    },
  ],
};
