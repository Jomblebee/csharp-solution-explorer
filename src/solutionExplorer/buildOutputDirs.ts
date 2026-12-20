// Which directory names hold build output. `bin` and `obj` are the SDK defaults; `bin.<suffix>` and
// `obj.<suffix>` are the same folders when a repository gives each environment its own, such as a dev
// container that builds into `obj.devcontainer/` so it does not overwrite what the host restored
// (BaseIntermediateOutputPath / BaseOutputPath). Neither ever holds a source file to show or watch.

const BUILD_OUTPUT_DIR = /^(bin|obj)(\..+)?$/i;

/** Whether a directory name is `bin`, `obj`, `bin.<suffix>` or `obj.<suffix>`, in any casing. */
export function isBuildOutputDirName(name: string): boolean {
  return BUILD_OUTPUT_DIR.test(name);
}

/** Whether a directory name is `obj` or `obj.<suffix>`: where a restore writes project.assets.json. */
export function isIntermediateDirName(name: string): boolean {
  return /^obj(\..+)?$/i.test(name);
}
