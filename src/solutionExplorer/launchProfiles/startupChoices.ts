// Pure helpers for the startup-project favorites shown in the Run & Search bar. Free of `vscode`
// imports so the list rules are unit-testable without an extension host.
import * as path from "node:path";

/** One entry of the bar's startup-project dropdown. */
export interface StartupChoice {
  fsPath: string;
  /** Project file name without extension, as the tree shows it. */
  name: string;
  favorite: boolean;
  /** Whether this is the current startup project. */
  current: boolean;
}

/** Adds `fsPath` to the favorites, or removes it when it is already one. Returns a new list. */
export function toggleFavorite(favorites: readonly string[], fsPath: string): string[] {
  return favorites.includes(fsPath) ? favorites.filter((p) => p !== fsPath) : [...favorites, fsPath];
}

function projectName(fsPath: string): string {
  return path.basename(fsPath, path.extname(fsPath));
}

/**
 * The dropdown entries: every favorite whose project file still exists, sorted by name, followed by
 * the current startup project when it is not a favorite, so the dropdown can always show it.
 * A missing favorite is hidden, not forgotten — it reappears when the project comes back.
 */
export function buildStartupChoices(
  favorites: readonly string[],
  startup: string | undefined,
  exists: (fsPath: string) => boolean,
): StartupChoice[] {
  const choices = [...new Set(favorites)]
    .filter(exists)
    .map((fsPath) => ({ fsPath, name: projectName(fsPath), favorite: true, current: fsPath === startup }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (startup && !favorites.includes(startup)) {
    choices.push({ fsPath: startup, name: projectName(startup), favorite: false, current: true });
  }
  return choices;
}
