// Finds a project's restore output when there may be more than one. Usually that is
// `obj/project.assets.json`. A repository that gives each environment its own intermediate folder
// (`obj.devcontainer/` in a dev container, `obj/` on the host) has one per environment, each with
// absolute paths that fit only where it was written. The one that fits here is the one MSBuild uses
// here, so that is the one to read; which folder that is cannot be told from the name alone.

import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import * as path from "node:path";
import { restoreOrigin } from "../../languageServer/restoreOrigin.js";
import { isIntermediateDirName } from "../buildOutputDirs.js";
import { getAssetsFilePath } from "./projectAssetsReader.js";

export interface AssetsCandidate {
  path: string;
  /** Parsed JSON, undefined when unreadable. */
  assets: unknown;
  mtimeMs: number;
}

/**
 * Picks the assets file to read among several: one written here (restoreOrigin "here") before one
 * written elsewhere, and among equals the newest, which is the last restore. Pure, so it is tested.
 */
export function pickAssetsFile(
  candidates: readonly AssetsCandidate[],
  projectFile: string,
  exists: (folder: string) => boolean,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const rank = (candidate: AssetsCandidate): number =>
    restoreOrigin(candidate.assets, projectFile, exists, platform).kind === "here" ? 1 : 0;
  const sorted = [...candidates].sort((a, b) => rank(b) - rank(a) || b.mtimeMs - a.mtimeMs);
  return sorted[0]?.path;
}

/**
 * The assets file of `projectFile` that fits this machine. Falls back to `obj/project.assets.json`
 * when there is none, so callers report a missing restore as before. Reads the candidates only when
 * there is more than one.
 */
export async function resolveAssetsFilePath(projectFile: string): Promise<string> {
  const projectDir = path.dirname(projectFile);
  const fallback = getAssetsFilePath(projectDir);
  let names: string[];
  try {
    names = (await readdir(projectDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && isIntermediateDirName(entry.name))
      .map((entry) => entry.name);
  } catch {
    return fallback;
  }
  const present: { path: string; mtimeMs: number }[] = [];
  await Promise.all(
    names.map(async (name) => {
      const file = path.join(projectDir, name, "project.assets.json");
      const info = await stat(file).catch(() => undefined);
      if (info?.isFile()) {
        present.push({ path: file, mtimeMs: info.mtimeMs });
      }
    }),
  );
  if (present.length <= 1) {
    return present[0]?.path ?? fallback;
  }
  const candidates = await Promise.all(
    present.map(async (candidate): Promise<AssetsCandidate> => {
      let assets: unknown;
      try {
        assets = JSON.parse(await readFile(candidate.path, "utf8")) as unknown;
      } catch {
        assets = undefined;
      }
      return { ...candidate, assets };
    }),
  );
  return pickAssetsFile(candidates, projectFile, existsSync) ?? fallback;
}
