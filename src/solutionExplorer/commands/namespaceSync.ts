// Pure rules behind "Adjust Namespaces" and the namespace question after moving C# files, like
// Rider's Adjust Namespaces and Visual Studio's Sync Namespaces. The work itself is Roslyn's
// "Change namespace to '…'" refactoring (it also fixes `using`s in other files); this module only
// finds where to ask for it and reads its answer. No `vscode` import, so it is unit-tested.

import { blankCommentsAndStrings } from "./typeDeclaration.js";

export interface NamespaceDeclaration {
  name: string;
  /** Offset of the first character of the name. */
  start: number;
  /** Offset after the last character of the name. */
  end: number;
  fileScoped: boolean;
}

const NAMESPACE = /\bnamespace\s+(@?[\p{L}_][\p{L}\p{N}_]*(?:\s*\.\s*@?[\p{L}_][\p{L}\p{N}_]*)*)\s*([;{])/gu;

/**
 * The file's namespace declaration, or `undefined` when it has none or more than one (Roslyn's
 * refactoring does not offer itself for those either).
 */
export function findNamespaceDeclaration(text: string): NamespaceDeclaration | undefined {
  const code = blankCommentsAndStrings(text);
  const matches = [...code.matchAll(NAMESPACE)];
  if (matches.length !== 1) {
    return undefined;
  }
  const match = matches[0];
  const start = (match.index ?? 0) + match[0].indexOf(match[1]);
  return {
    name: match[1].replace(/\s+/g, ""),
    start,
    end: start + match[1].length,
    fileScoped: match[2] === ";",
  };
}

/**
 * The title of Roslyn's code action (`Change_namespace_to_0`) in every language the server comes with; it
 * follows the language of the operating system, and the action carries nothing else to know it by.
 */
const CHANGE_NAMESPACE_TITLES = [
  "Change namespace to '{0}'",
  "Změnit obor názvů na {0}",
  'Namespace in "{0}" ändern',
  'Cambiar el espacio de nombres "{0}"',
  "Remplacer l’espace de noms par '{0}'",
  "Modifica lo spazio dei nomi in '{0}'",
  "名前空間を '{0}' に変更します",
  "네임스페이스를 '{0}'(으)로 변경",
  "Zmień przestrzeń nazw na „{0}”",
  "Alterar o namespace para '{0}'",
  'Изменить пространство имен на "{0}"',
  "Ad alanını '{0}' olarak değiştir",
  "将命名空间更改为“{0}”",
  "將命名空間變更為 ‘{0}'",
].map((title) => title.split("{0}"));

const QUALIFIED_NAME = /^@?[\p{L}_][\p{L}\p{N}_]*(\.@?[\p{L}_][\p{L}\p{N}_]*)*$/u;

/** The target namespace of Roslyn's "Change namespace to 'X'" code action, else `undefined`. */
export function changeNamespaceTarget(title: string): string | undefined {
  for (const [before, after] of CHANGE_NAMESPACE_TITLES) {
    if (title.startsWith(before) && title.endsWith(after)) {
      const name = title.slice(before.length, title.length - after.length);
      if (QUALIFIED_NAME.test(name)) {
        return name;
      }
    }
  }
  return undefined;
}

/** Whether a path names a C# source file we should look at (not generated, not in bin/obj). */
export function isAdjustableSource(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  if (!normalized.toLowerCase().endsWith(".cs")) {
    return false;
  }
  if (/\/(bin|obj)\//i.test(normalized)) {
    return false;
  }
  return !/\.(g|designer|generated)\.cs$/i.test(normalized);
}

/** One entry of the list to choose from. */
export function describeChange(change: { from: string; to: string }, relativeFile: string): { label: string; description: string } {
  return { label: relativeFile, description: `${change.from} → ${change.to}` };
}
