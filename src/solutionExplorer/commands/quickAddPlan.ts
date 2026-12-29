// Turns the text typed into Quick Add (Shift+F2) into what to create: the folders on the way and
// the file, with the template that fits its name. Free of `vscode` imports so the rules are
// unit-testable without an extension host.

import { isCsharpIdentifier, isRazorComponentName } from "../csharpIdentifier.js";

/** Which template a new file gets. */
export type QuickAddKind = "class" | "interface" | "razor" | "empty";

export interface QuickAddFile {
  /** The file name with extension, e.g. `Foo.cs`. */
  fileName: string;
  /** The file name without extension, e.g. `Foo` — the type or component name. */
  stem: string;
  extension: string;
  kind: QuickAddKind;
}

export type QuickAddPlan =
  | {
      ok: true;
      /** Folders below the target folder, outermost first (created when missing). */
      folders: string[];
      /** Undefined when the input names only folders (it ends with `/`). */
      file?: QuickAddFile;
    }
  | { ok: false; error: string };

// oxlint-disable-next-line no-control-regex -- control characters are not allowed in file names
const INVALID_CHARS = /[<>:"|?*\u0000-\u001f]/;

/**
 * Plans `Services/Orders/OrderService.cs` style input, like Visual Studio's "Add New File"
 * (Shift+F2): slashes create folders, a name without extension becomes a `.cs` class (an interface
 * when it looks like `IName`), `.razor` gets the component template, any other extension an empty
 * file, and a trailing slash creates only folders.
 */
export function planQuickAdd(input: string): QuickAddPlan {
  const text = input.trim().replace(/\\/g, "/");
  if (!text) {
    return { ok: false, error: "Type a file name, e.g. OrderService.cs, Models/Order.cs or Folder/" };
  }
  if (text.startsWith("/") || /^[A-Za-z]:/.test(text)) {
    return { ok: false, error: "Use a path relative to the target folder" };
  }
  const foldersOnly = text.endsWith("/");
  const segments = text.split("/").filter((s, i, all) => !(foldersOnly && i === all.length - 1 && s === ""));
  for (const segment of segments) {
    if (segment.trim() === "") {
      return { ok: false, error: "The path contains an empty folder name" };
    }
    if (segment === "." || segment === "..") {
      return { ok: false, error: "'.' and '..' are not allowed" };
    }
    if (INVALID_CHARS.test(segment)) {
      return { ok: false, error: `'${segment}' contains a character that is not allowed in file names` };
    }
    if (segment !== segment.trim()) {
      return { ok: false, error: `'${segment}' starts or ends with a space` };
    }
  }
  if (foldersOnly) {
    return { ok: true, folders: segments };
  }

  const folders = segments.slice(0, -1);
  let fileName = segments[segments.length - 1];
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) {
    fileName = `${fileName}.cs`;
  }
  const extension = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
  const stem = fileName.slice(0, fileName.lastIndexOf("."));

  if (extension === ".cs") {
    if (!isCsharpIdentifier(stem)) {
      return { ok: false, error: `'${stem}' is not a valid C# type name` };
    }
    const kind = /^I\p{Lu}/u.test(stem) ? "interface" : "class";
    return { ok: true, folders, file: { fileName, stem, extension, kind } };
  }
  if (extension === ".razor") {
    if (!isRazorComponentName(stem)) {
      return { ok: false, error: "Razor component names must start with an uppercase letter (Blazor convention)" };
    }
    return { ok: true, folders, file: { fileName, stem, extension, kind: "razor" } };
  }
  return { ok: true, folders, file: { fileName, stem, extension, kind: "empty" } };
}
