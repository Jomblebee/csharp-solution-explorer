// Whether a project's restore output (obj/project.assets.json) was written on this machine, for the
// check after the language server has loaded (restoreCheck.ts). Pure, so the rules are unit-tested.
//
// The case it exists for: one checkout used from two places, such as a dev container and its host,
// or a folder copied to another machine. A restore writes absolute paths into the assets file: the
// NuGet package folder and the project's own path. Read from the other place, the file is present and
// looks complete, so Roslyn does not restore on its own; instead every design-time build fails with
// "package X was not found" and the project does not load at all.

import * as path from "node:path";

export type RestoreOrigin =
  /** Written here: every package folder exists and the project path is this one. */
  | { kind: "here" }
  /** No assets file, or one that cannot be read: the language server's own restore covers it. */
  | { kind: "unknown" }
  /** Written somewhere else; `detail` names what does not fit, for the log. */
  | { kind: "elsewhere"; reason: "packageFolder" | "projectPath"; detail: string };

interface AssetsHead {
  packageFolders?: Record<string, unknown>;
  project?: { restore?: { projectPath?: unknown } };
}

/**
 * Judges one assets file. `assets` is its parsed JSON (undefined when missing or unreadable),
 * `projectFile` the project's path on this machine, `exists` a file system probe.
 */
export function restoreOrigin(
  assets: unknown,
  projectFile: string,
  exists: (folder: string) => boolean,
  platform: NodeJS.Platform = process.platform,
): RestoreOrigin {
  if (!assets || typeof assets !== "object") {
    return { kind: "unknown" };
  }
  const head = assets as AssetsHead;
  const restoredPath = head.project?.restore?.projectPath;
  if (typeof restoredPath === "string" && restoredPath !== "" && !samePath(restoredPath, projectFile, platform)) {
    return { kind: "elsewhere", reason: "projectPath", detail: restoredPath };
  }
  for (const folder of Object.keys(head.packageFolders ?? {})) {
    if (!exists(folder)) {
      return { kind: "elsewhere", reason: "packageFolder", detail: folder };
    }
  }
  return { kind: "here" };
}

function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  const p = platform === "win32" ? path.win32 : path.posix;
  const normalize = (value: string): string => {
    const normalized = p.normalize(value);
    return platform === "win32" ? normalized.toLowerCase() : normalized;
  };
  return normalize(a) === normalize(b);
}

export type ForeignRestoreChoice = "ask" | "always" | "never";

/** The `restoreForeignProjects` setting, with anything unknown read as the default. */
export function foreignRestoreChoice(value: unknown): ForeignRestoreChoice {
  return value === "always" || value === "never" ? value : "ask";
}
