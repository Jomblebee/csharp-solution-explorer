import * as path from "node:path";
import * as vscode from "vscode";
import { errorText } from "../shared/errorText.js";
import {
  closeEndsDebugging,
  customEntries,
  hostEnv,
  isPrivateWindow,
  listBrowsers,
  readSelection,
  setCustomEntries,
  setPrivateWindow,
  setSelectedBrowser,
  useOwnWindow,
} from "./browserSettings.js";
import { isRemoteWindow } from "../shared/remoteWindow.js";
import { capabilityLine, customBrowser, splitArguments, type CustomBrowserEntry } from "./catalog.js";

type Item = vscode.QuickPickItem & { action?: "choose" | "add" | "private"; id?: string };

const REMOVE_BUTTON: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("trash"), tooltip: "Remove this browser" };

export async function selectBrowser(): Promise<void> {
  try {
    const action = await pickOnce();
    if (action === "again") {
      await selectBrowser();
    } else if (action === "add") {
      await addBrowser();
    }
  } catch (err) {
    void vscode.window.showErrorMessage(`Could not change the browser: ${errorText(err)}`);
  }
}

function pickOnce(): Promise<"again" | "add" | undefined> {
  const picker = vscode.window.createQuickPick<Item>();
  picker.title = "Select Browser for F5";
  picker.placeholder = isRemoteWindow()
    ? "The browser opens on your computer; paths of your own entries mean your computer too"
    : "Which browser should F5 and Ctrl+F5 open?";
  picker.matchOnDetail = true;
  picker.items = buildItems();
  picker.activeItems = picker.items.filter((item) => item.description === "current");

  return new Promise((resolve, reject) => {
    let result: Promise<"again" | "add" | undefined> = Promise.resolve(undefined);
    const finish = (next: typeof result): void => {
      result = next;
      picker.hide();
    };
    picker.onDidAccept(() => {
      const item = picker.selectedItems[0];
      if (item?.action === "add") {
        finish(Promise.resolve("add"));
      } else if (item?.action === "private") {
        finish(setPrivateWindow(!isPrivateWindow()).then(() => "again" as const));
      } else if (item?.id) {
        finish(setSelectedBrowser(item.id).then(() => undefined));
      }
    });
    picker.onDidTriggerItemButton(({ item }) => {
      const remaining = customEntries().filter((entry) => `custom:${entry.name}` !== item.id);
      finish(setCustomEntries(remaining).then(() => "again" as const));
    });
    picker.onDidHide(() => {
      picker.dispose();
      result.then(resolve, reject);
    });
    picker.show();
  });
}

function buildItems(): Item[] {
  const context = { remote: isRemoteWindow(), ownWindow: useOwnWindow(), closeEndsDebugging: closeEndsDebugging() };
  const selected = readSelection().browser.id;
  const browsers = listBrowsers();
  const items: Item[] = browsers.map((browser) => ({
    id: browser.id,
    action: "choose",
    label: browser.name,
    description: browser.id === selected ? "current" : undefined,
    detail: capabilityLine(browser, context),
    buttons: browser.id.startsWith("custom:") ? [REMOVE_BUTTON] : [],
  }));
  // Entries whose program is gone stay listed, so they can be removed.
  for (const entry of customEntries()) {
    const id = `custom:${entry.name}`;
    if (!browsers.some((browser) => browser.id === id)) {
      items.push({ id, label: `$(warning) ${entry.name}`, detail: `Not found: ${entry.path}`, buttons: [REMOVE_BUTTON] });
    }
  }
  items.push(
    { label: "", kind: vscode.QuickPickItemKind.Separator },
    { action: "add", label: "$(add) Add a browser…" },
    {
      action: "private",
      label: `Private window: ${isPrivateWindow() ? "on" : "off"}`,
      detail: "Start without saved logins and history, where the browser supports it",
    },
  );
  return items;
}

async function addBrowser(): Promise<void> {
  const program = await askForProgram();
  if (!program) {
    return;
  }
  const taken = new Set(customEntries().map((entry) => entry.name));
  const name = await vscode.window.showInputBox({
    title: "Add a Browser: Name",
    value: path.basename(program).replace(/\.(exe|app|appimage)$/i, ""),
    ignoreFocusOut: true,
    validateInput: (value) => {
      if (!value.trim()) {
        return "Enter a name.";
      }
      return taken.has(value.trim()) ? "There is already a browser with this name." : undefined;
    },
  });
  if (name === undefined) {
    return;
  }
  const args = await vscode.window.showInputBox({
    title: "Add a Browser: Arguments (optional)",
    prompt: "{url} stands for the address; without it the address is appended.",
    ignoreFocusOut: true,
  });
  if (args === undefined) {
    return;
  }
  const entry: CustomBrowserEntry = { name: name.trim(), path: program };
  const parts = splitArguments(args);
  if (parts.length > 0) {
    entry.args = parts;
  }
  await setCustomEntries([...customEntries(), entry]);
  await setSelectedBrowser(`custom:${entry.name}`);
}

async function askForProgram(): Promise<string | undefined> {
  // In a remote window the file dialog would show the remote machine, not the one the browser is on.
  if (!isRemoteWindow()) {
    const browse = { label: "$(folder-opened) Choose the program…" };
    const type = { label: "$(edit) Type a path…" };
    const way = await vscode.window.showQuickPick([browse, type], { title: "Add a Browser" });
    if (!way) {
      return undefined;
    }
    if (way === browse) {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        openLabel: "Add Browser",
        defaultUri: process.platform === "darwin" ? vscode.Uri.file("/Applications") : undefined,
      });
      return picked?.[0]?.fsPath;
    }
  }
  const typed = await vscode.window.showInputBox({
    title: "Add a Browser: Program",
    prompt: isRemoteWindow() ? "Path of the browser on your computer" : "Path of the browser program",
    ignoreFocusOut: true,
    validateInput: (value) => {
      if (!value.trim()) {
        return "Enter a path.";
      }
      return isRemoteWindow() || customBrowser({ name: "new", path: value.trim() }, hostEnv())
        ? undefined
        : "No program found at this path.";
    },
  });
  return typed?.trim();
}
