// Startup project and launch profiles: choosing them changes no file; editing them in the profile
// picker or in Project Properties changes exactly that in launchSettings.json.

import { type Area, type TestContext } from "../area.js";
import { waitFor } from "../cdp.js";
import { replaced } from "../files.js";
import { Webview } from "../webview.js";
import { openPanel } from "./properties.js";

const SETTINGS = "src/TaskFlow.Web/Properties/launchSettings.json";

const json = (profile: object): string => JSON.stringify(profile, null, 2).replaceAll("\n", "\n    ");

/** The content with one more profile after the last one. */
const added = (content: string, name: string, profile: object): string =>
  replaced(content, "\n    }\n  }\n}\n", `\n    },\n    "${name}": ${json(profile)}\n  }\n}\n`);

/** The control labelled `label` in the card of the profile `name`. */
const field = (name: string, label: string): string =>
  `const card = [...doc.querySelectorAll("details.profile")].find((d) => d.querySelector("summary .field-label")?.textContent === "${name}");
   const row = [...card?.querySelectorAll(".profile-field") ?? []].find((f) => f.querySelector(".field-label")?.textContent === "${label}");
   return row?.querySelector("input, textarea, select");`;

/**
 * Opens the card of a profile. Every write rebuilds the cards, closed, and the panel evaluates the
 * project again afterwards, which rebuilds them once more; hence the wait for that to be over.
 */
async function expand(view: Webview, name: string): Promise<void> {
  const card = `[...doc.querySelectorAll("details.profile")].find((d) => d.querySelector("summary .field-label")?.textContent === "${name}")`;
  // Also the file watcher rebuilds them: wait until this card has been the same element for a moment.
  await waitFor("the profile cards to stay", () =>
    view.evaluate<boolean>(
      `const d = ${card};
       if (!d || doc.body.innerText.includes("Evaluating with MSBuild")) return d ? false : null;
       d.seenSince ??= Date.now();
       return Date.now() - d.seenSince > 1000;`,
    ),
  );
  await waitFor(`the profile ${name} to open`, async () => {
    const open = await view.evaluate<string>(`const d = ${card}; return d ? String(d.open) : null;`);
    if (open === "false") {
      await view.click("summary", `return ${card}?.querySelector("summary");`);
    }
    return open === "true";
  });
}

/** Clicks a button on a row of the profile picker, which shows them for the row under the pointer. */
async function rowButton(t: TestContext, profile: string, button: string): Promise<void> {
  const row = `all(document).find((e) => e.matches(".quick-input-list .monaco-list-row") && visible(e) && norm(e.querySelector(".label-name")?.textContent ?? "") === args[0])`;
  const action = `return [...(${row})?.querySelectorAll(".action-label") ?? []].find((e) => (e.getAttribute("aria-label") ?? "").startsWith(args[1]));`;
  // A list that renders anew drops the hover, and the buttons with it.
  for (let attempt = 1; ; attempt++) {
    await t.window.hover({ text: profile, script: `return ${row};`, args: [profile] });
    try {
      await t.window.click({ text: `${button} of ${profile}`, script: action, args: [profile, button] }, "left", 3000);
      return;
    } catch (error) {
      if (attempt === 3) {
        throw error;
      }
    }
  }
}

export const launch: Area = {
  name: "launch",
  open: () => ({}),
  checks: [
    {
      name: "Choosing startup project and profile changes no file",
      run: async (t) => {
        const view = new Webview(t.window);
        const choose = await waitFor("the startup project list", () =>
          view.evaluate<string>(
            `const select = doc.querySelector('select[aria-label="Startup project"]');
             return [...select?.options ?? []].find((o) => o.textContent.startsWith("Choose project"))?.value ?? null;`,
          ),
        );
        await view.select("startup", `return doc.querySelector('select[aria-label="Startup project"]');`, choose);
        await t.ui.pick("TaskFlow.Web");
        await t.window.see({ text: "TaskFlow.Web", selector: ".statusbar-item" });
        await view.select("profile", `return doc.querySelector('select[aria-label="Launch profile"]');`, "https-no-browser");
        await t.window.see({ text: "https-no-browser", selector: ".statusbar-item" });
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "Panel: arguments and environment of one profile",
      run: async (t) => {
        const content = t.files.read(SETTINGS);
        const view = await openPanel(t, "TaskFlow.Web");
        const open = () => expand(view, "http");
        await view.fill("arguments", field("http", "Arguments"), "--seed", open);
        const environment = `        "ASPNETCORE_ENVIRONMENT": "Development"\n      }`;
        const first = content.indexOf(environment) + environment.length;
        const withArguments = `${content.slice(0, first)},\n      "commandLineArgs": "--seed"${content.slice(first)}`;
        await t.files.expectChanges(t.before, { [SETTINGS]: withArguments });
        await view.fill("environment", field("http", "Environment variables"), "ASPNETCORE_ENVIRONMENT=Staging\nSEED=1", open);
        const at = withArguments.indexOf(`"Development"`);
        await t.files.expectChanges(t.before, {
          [SETTINGS]: `${withArguments.slice(0, at)}"Staging",\n        "SEED": "1"${withArguments.slice(at + `"Development"`.length)}`,
        });
      },
    },
    {
      name: "Panel: add, rename and delete a profile",
      run: async (t) => {
        const content = t.files.read(SETTINGS);
        const view = await openPanel(t, "TaskFlow.Web");
        await view.button("Add profile");
        await t.ui.pick("Project");
        await t.ui.input("Profile name", "HTTP", false);
        await t.ui.expectInvalid(`A profile named "HTTP" already exists.`);
        await view.button("Add profile");
        await t.ui.pick("Project");
        await t.ui.input("Profile name", "local");
        await t.files.expectChanges(t.before, { [SETTINGS]: added(content, "local", { commandName: "Project" }) });
        await expand(view, "local");
        await view.button("Rename", `[...doc.querySelectorAll("details.profile")].find((d) => d.open)`);
        await t.ui.input("Rename launch profile", "nearby");
        await t.files.expectChanges(t.before, { [SETTINGS]: added(content, "nearby", { commandName: "Project" }) });
        await expand(view, "nearby");
        await view.button("Delete", `[...doc.querySelectorAll("details.profile")].find((d) => d.open)`);
        await t.ui.dialog(`Delete the launch profile "nearby"?`, "Delete");
        await t.files.expectChanges(t.before, {});
      },
    },
    {
      name: "Picker: duplicate a profile, then delete it only after confirmation",
      run: async (t) => {
        const content = t.files.read(SETTINGS);
        const copy = added(content, "http - Copy", {
          commandName: "Project",
          dotnetRunMessages: true,
          launchBrowser: true,
          applicationUrl: "http://localhost:5200",
          environmentVariables: { ASPNETCORE_ENVIRONMENT: "Development" },
        });
        const open = () => t.ui.menu(["src", "TaskFlow.Web"], "Select Launch Profile...");
        await open();
        await rowButton(t, "http", "Duplicate profile");
        await t.ui.input("new name", "http - Copy");
        await t.files.expectChanges(t.before, { [SETTINGS]: copy });
        // The copy's editor opens; leaving it should return to the picker.
        await t.window.see({ text: "Pick something to change", selector: ".quick-input-widget" });
        await t.window.press({ selector: ".quick-input-widget" }, "Escape");
        const picker = () => t.window.see({ text: "https-no-browser", selector: ".quick-input-list .monaco-list-row" });
        await picker();
        await rowButton(t, "http - Copy", "Delete profile");
        await t.ui.dialog(`Delete launch profile "http - Copy"?`, "Escape");
        await t.files.expectChanges(t.before, { [SETTINGS]: copy });
        await picker();
        await rowButton(t, "http - Copy", "Delete profile");
        await t.ui.dialog(`Delete launch profile "http - Copy"?`, "Delete");
        await t.files.expectChanges(t.before, {});
        await picker();
        await t.ui.closeQuickInput();
      },
    },
    {
      name: "A file with comments is read but not changed, in the picker and in the panel",
      run: async (t) => {
        t.files.write(SETTINGS, `// keep me\n${t.files.read(SETTINGS)}`);
        const before = t.files.snapshot();
        await t.ui.menu(["src", "TaskFlow.Web"], "Select Launch Profile...");
        await rowButton(t, "http", "Duplicate profile");
        await t.ui.input("new name", "http - Copy");
        await t.ui.notification("launchSettings.json was not changed");
        await t.window.see({ text: "https-no-browser", selector: ".quick-input-list .monaco-list-row" });
        await t.ui.closeQuickInput();
        await t.ui.command("Notifications: Clear All Notifications");
        const view = await openPanel(t, "TaskFlow.Web");
        await view.fill("arguments", field("http", "Arguments"), "--seed", () => expand(view, "http"));
        await t.ui.notification("launchSettings.json was not changed");
        await t.files.expectChanges(before, {});
        await t.window.click({ text: "Open File", selector: ".notifications-toasts .monaco-button, .notifications-center .monaco-button" });
        await t.window.see({ text: "launchSettings.json", selector: ".tabs-container .tab.active" });
      },
    },
  ],
};
