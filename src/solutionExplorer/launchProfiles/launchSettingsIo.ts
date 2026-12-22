// Reading and writing a project's `Properties/launchSettings.json`. The only place in the launch
// profile code that touches the file system, so the parsing (`launchSettingsReader`), the edit
// arithmetic (`launchProfileEdits`) and the writing (`launchSettingsWriter`) all stay pure and
// unit-testable around it.

import * as vscode from "vscode";
import {
  getLaunchSettingsPath,
  ParsedLaunchSettings,
  parseLaunchSettings,
} from "../parsers/launchSettingsReader.js";
import {
  applyLaunchSettingsEdit,
  EditableProfileFields,
  LaunchSettingsEdit,
  LaunchSettingsError,
} from "../parsers/launchSettingsWriter.js";
import { buildFieldChange } from "./launchProfileEdits.js";
import { errorText } from "../../shared/errorText.js";
import { decodeUtf8KeepingBom } from "../../shared/utf8.js";
import { TargetProject } from "../workspaceProjects.js";

/**
 * Reads a project's launch profiles. A missing or unreadable file is not an error — it just means
 * the project has no profiles, so callers get an empty result rather than having to null-check.
 */
export async function readLaunchSettings(projectRootDir: vscode.Uri): Promise<ParsedLaunchSettings> {
  const uri = vscode.Uri.file(getLaunchSettingsPath(projectRootDir.fsPath));
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    return parseLaunchSettings(new TextDecoder().decode(bytes));
  } catch {
    return { profiles: [] };
  }
}

/**
 * The raw text of a project's launchSettings.json, for a write that must preserve everything in it.
 * Only a missing file counts as empty.
 */
async function readLaunchSettingsRaw(uri: vscode.Uri): Promise<string> {
  try {
    return decodeUtf8KeepingBom(await vscode.workspace.fs.readFile(uri));
  } catch (err) {
    if (err instanceof vscode.FileSystemError && err.code === "FileNotFound") {
      return "";
    }
    throw new LaunchSettingsError(`launchSettings.json was not changed, because it cannot be read: ${errorText(err)}`);
  }
}

/**
 * Applies an edit, built from the file's current profiles, and writes the file. Returns false when the
 * file cannot be changed without a loss; the user is told so and can open it.
 */
export async function persist(
  project: TargetProject,
  buildEdit: (settings: ParsedLaunchSettings) => LaunchSettingsEdit,
): Promise<boolean> {
  const uri = vscode.Uri.file(getLaunchSettingsPath(project.rootDir.fsPath));
  let text: string;
  try {
    const raw = await readLaunchSettingsRaw(uri);
    text = applyLaunchSettingsEdit(raw, buildEdit(parseLaunchSettings(raw)));
  } catch (err) {
    if (!(err instanceof LaunchSettingsError)) {
      throw err;
    }
    void offerToOpen(uri, err.message);
    return false;
  }
  // `writeFile` creates the `Properties/` directory as needed.
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));
  return true;
}

async function offerToOpen(uri: vscode.Uri, message: string): Promise<void> {
  const OPEN = "Open File";
  if ((await vscode.window.showErrorMessage(`C# Solution Explorer: ${message}`, OPEN)) === OPEN) {
    await vscode.commands.executeCommand("vscode.open", uri);
  }
}

/** Mutates one profile's fields (optionally renaming it) and writes the file; returns as `persist`. */
export function writeFieldChange(
  project: TargetProject,
  targetName: string,
  mutate: (fields: EditableProfileFields) => void,
  renameTo?: string,
): Promise<boolean> {
  return persist(project, (settings) => buildFieldChange(settings, targetName, mutate, renameTo));
}
