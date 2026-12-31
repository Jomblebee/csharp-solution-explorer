// Tells the language server when the generated .editorconfig of a Razor project has changed, in folders
// whose path holds `#` or `;`. No `vscode` import, so it is unit-tested.
//
// Roslyn cuts such paths off (https://github.com/dotnet/roslyn/issues/51692), so a new component that the
// generated file does not list yet gets a wrong namespace: other files do not find it, and Rename misses the
// class in its .razor.cs. Reading the file again corrects that, but on Linux VS Code misses changes in an
// `obj` folder that was created after VS Code started, and the server never reads it again.

import type { Dirent } from "node:fs";
import * as path from "node:path";

/** What the sync needs from outside. */
export interface ConfigSyncHost {
  readdir(folder: string): Promise<Dirent[]>;
  /** When the file was last written, in ms; undefined when it is gone. */
  modified(file: string): Promise<number | undefined>;
  notify(files: string[]): void;
  sleep(ms: number): Promise<void>;
  now(): number;
}

const GENERATED_CONFIG = ".GeneratedMSBuildEditorConfig.editorconfig";

/** The server's design-time build rewrites the file about half a second after the new component. */
const INTERVAL_MS = 250;
const WATCH_MS = 30_000;

/** Whether Roslyn cuts this path off. */
export const isCutPath = (folder: string): boolean => /[#;]/.test(folder);

export class GeneratedConfigSync {
  /** Until when each project folder is watched. */
  private readonly until = new Map<string, number>();
  /** The state last reported, or found before anything changed. */
  private readonly seen = new Map<string, number>();
  private disposed = false;

  constructor(private readonly host: ConfigSyncHost) {}

  /** Call for every new Razor file. Resolves when its project is no longer watched. */
  async componentCreated(file: string): Promise<void> {
    if (!isCutPath(file)) {
      return;
    }
    const created = this.host.now();
    const project = await this.projectFolder(file);
    if (project === undefined || !isCutPath(project)) {
      return;
    }
    const watched = this.until.has(project);
    this.until.set(project, created + WATCH_MS);
    if (watched) {
      return;
    }
    try {
      while (!this.disposed && this.host.now() < (this.until.get(project) ?? 0)) {
        await this.reportChanges(project, created);
        await this.host.sleep(INTERVAL_MS);
      }
    } finally {
      this.until.delete(project);
    }
  }

  dispose(): void {
    this.disposed = true;
  }

  private async reportChanges(project: string, created: number): Promise<void> {
    const changed: string[] = [];
    for (const file of await this.generatedConfigs(path.join(project, "obj"))) {
      const modified = await this.host.modified(file);
      if (modified === undefined) {
        continue;
      }
      // Seen for the first time: it counts as changed when it is not older than the new component.
      if (modified !== this.seen.get(file) && (this.seen.has(file) || modified >= created - INTERVAL_MS)) {
        changed.push(file);
      }
      this.seen.set(file, modified);
    }
    if (changed.length > 0 && !this.disposed) {
      this.host.notify(changed);
    }
  }

  /** `obj/<configuration>/<framework>/<project>.GeneratedMSBuildEditorConfig.editorconfig`, at most one folder deeper. */
  private async generatedConfigs(folder: string, depth = 3): Promise<string[]> {
    const entries = await this.host.readdir(folder).catch(() => []);
    const found = entries.filter((one) => one.isFile() && one.name.endsWith(GENERATED_CONFIG)).map((one) => path.join(folder, one.name));
    if (depth > 0) {
      for (const one of entries.filter((entry) => entry.isDirectory())) {
        found.push(...(await this.generatedConfigs(path.join(folder, one.name), depth - 1)));
      }
    }
    return found;
  }

  /** The nearest folder above `file` that holds a `.csproj`. */
  private async projectFolder(file: string): Promise<string | undefined> {
    for (let folder = path.dirname(file); ; folder = path.dirname(folder)) {
      const entries = await this.host.readdir(folder).catch(() => []);
      if (entries.some((one) => one.name.endsWith(".csproj"))) {
        return folder;
      }
      if (folder === path.dirname(folder)) {
        return undefined;
      }
    }
  }
}
