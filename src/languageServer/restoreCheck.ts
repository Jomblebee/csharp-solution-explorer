// After the language server has loaded the solution: find projects whose restore output was written
// on another machine or under another path (see restoreOrigin.ts), say so, and restore them here.
// Roslyn's own automatic restore does not cover this case, because the assets file is present.

import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import * as vscode from "vscode";
import { resolveAssetsFilePath } from "../solutionExplorer/parsers/assetsLocation.js";
import { restore } from "../solutionExplorer/dotnetCli.js";
import { findWorkspaceProjects } from "../solutionExplorer/workspaceProjects.js";
import { foreignRestoreChoice, restoreOrigin, type RestoreOrigin } from "./restoreOrigin.js";
import type { ServerStateStore } from "./serverState.js";

const SETTING = "restoreForeignProjects";

export interface ForeignProject {
  project: string;
  origin: Extract<RestoreOrigin, { kind: "elsewhere" }>;
}

/** The projects of the active solution whose assets file was written elsewhere. */
export async function findForeignProjects(): Promise<{ foreign: ForeignProject[]; total: number }> {
  const projects = await findWorkspaceProjects();
  const foreign: ForeignProject[] = [];
  await Promise.all(
    projects.map(async ({ uri }) => {
      const origin = restoreOrigin(await readAssets(uri.fsPath), uri.fsPath, existsSync);
      if (origin.kind === "elsewhere") {
        foreign.push({ project: uri.fsPath, origin });
      }
    }),
  );
  foreign.sort((a, b) => a.project.localeCompare(b.project));
  return { foreign, total: projects.length };
}

async function readAssets(projectFile: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(await resolveAssetsFilePath(projectFile), "utf8")) as unknown;
  } catch {
    return undefined;
  }
}

export interface RestoreCheckHost {
  state: ServerStateStore;
  output: vscode.LogOutputChannel;
  /** Restarts the language server, so it loads the restored projects. */
  restartServer: () => Promise<void>;
}

/**
 * Runs the check once per server start. A restore this check started is not repeated for the same
 * solution in this session: when the projects still do not fit afterwards, it says so instead of
 * restoring and restarting in a loop.
 */
export class RestoreCheck {
  private readonly restoredFor = new Set<string>();
  /** A check reading the assets files; a question waiting for the user does not count. */
  private checking = false;

  constructor(private readonly host: RestoreCheckHost) {}

  async run(): Promise<void> {
    const choice = foreignRestoreChoice(
      vscode.workspace.getConfiguration("csharpSolutionExplorer.languageServer").get<unknown>(SETTING),
    );
    if (choice === "never" || this.checking) {
      return;
    }
    let found: Awaited<ReturnType<typeof findForeignProjects>>;
    this.checking = true;
    try {
      found = await findForeignProjects();
    } finally {
      this.checking = false;
    }
    // Not under `checking`: an unanswered question must not keep the check after the next server
    // start from running.
    await this.act(choice, found.foreign, found.total);
  }

  private async act(choice: "ask" | "always", foreign: ForeignProject[], total: number): Promise<void> {
    if (foreign.length === 0) {
      return;
    }
    const { output } = this.host;
    output.warn(
      `[restore] ${foreign.length} of ${total} projects were restored on another machine or under another path; the language server cannot load them:`,
    );
    for (const { project, origin } of foreign) {
      output.warn(
        origin.reason === "packageFolder"
          ? `[restore]   ${project}: package folder ${origin.detail} does not exist here`
          : `[restore]   ${project}: restored as ${origin.detail}`,
      );
    }

    const target = this.host.state.status.solution;
    const key = target ?? foreign.map((f) => f.project).join("|");
    if (this.restoredFor.has(key)) {
      void vscode.window
        .showErrorMessage(
          vscode.l10n.t(
            "{0} projects still do not fit this machine after the restore, so the language server cannot load them. The C# Language Server log lists them.",
            foreign.length,
          ),
          vscode.l10n.t("Show Log"),
        )
        .then((picked) => picked && output.show(true));
      return;
    }

    if (choice === "ask") {
      const restoreLabel = vscode.l10n.t("Restore");
      const alwaysLabel = vscode.l10n.t("Always Restore");
      const skipLabel = vscode.l10n.t("Don't Restore");
      // An error, not a warning: VS Code keeps an error with buttons on screen until one is picked,
      // while a warning slides into the notification center after a few seconds and the projects
      // stay unloaded without anyone having decided. They do fail to load, so it is no overstatement.
      // No "Show Log" button: picking it would close the question; the message points to the log.
      const picked = await vscode.window.showErrorMessage(
        vscode.l10n.t(
          "{0} of {1} projects were restored on another machine or under another path (for example a dev container and its host sharing this folder). The language server cannot load them until they are restored here. The C# Language Server log lists them.",
          foreign.length,
          total,
        ),
        restoreLabel,
        alwaysLabel,
        skipLabel,
      );
      if (picked === alwaysLabel) {
        await vscode.workspace
          .getConfiguration("csharpSolutionExplorer.languageServer")
          .update(SETTING, "always", vscode.ConfigurationTarget.Global);
      } else if (picked !== restoreLabel) {
        return;
      }
    }

    this.restoredFor.add(key);
    if (await this.restore(target ? [target] : foreign.map((f) => f.project))) {
      await this.host.restartServer();
    }
  }

  /** Restores the solution (or the projects) with progress; false when it failed. */
  private async restore(targets: string[]): Promise<boolean> {
    const { state, output } = this.host;
    state.update({ activity: "Restoring packages…" });
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: vscode.l10n.t("Restoring NuGet packages…") },
        async () => {
          for (const target of targets) {
            // --force: NuGet's no-op check can call such a project up to date and leave the assets
            // file as it is, for example when only that file came from the other place.
            output.info(`[restore] dotnet restore --force ${target}`);
            await restore(target, { force: true });
          }
        },
      );
      output.info("[restore] Restore finished; restarting the language server.");
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      output.error(`[restore] Restore failed: ${message}`);
      void vscode.window
        .showErrorMessage(vscode.l10n.t("The NuGet restore failed: {0}", firstLine(message)), vscode.l10n.t("Show Log"))
        .then((picked) => picked && output.show(true));
      return false;
    } finally {
      state.update({ activity: undefined });
    }
  }
}

function firstLine(text: string): string {
  return text.split(/\r?\n/, 1)[0] ?? text;
}
