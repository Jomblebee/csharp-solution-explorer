// @ts-check
// Which projects the manager ticks for the selected package. As in Visual Studio: the ones that have
// it, so that one click never installs a package into projects nobody chose.
//
// Plain script like the others; also loaded by the unit tests, so it only touches `globalThis`.

(function () {
  "use strict";

  /** @typedef {{ fsPath: string, packages: { id: string, version: string }[] }} Project */

  /**
   * @param {Project} project
   * @param {string} id
   * @returns {string | undefined}
   */
  function installedVersionInProject(project, id) {
    const lower = id.toLowerCase();
    return project.packages.find((p) => p.id.toLowerCase() === lower)?.version;
  }

  /**
   * The projects holding the package. When none does: the project the manager was opened for, or
   * the only project of the solution.
   *
   * @param {Project[]} projects
   * @param {string | null} id
   * @param {string} [preselectFsPath]
   * @returns {string[]}
   */
  function defaultTicks(projects, id, preselectFsPath) {
    if (!id) return [];
    const holding = projects.filter((p) => installedVersionInProject(p, id) !== undefined);
    if (holding.length) return holding.map((p) => p.fsPath);
    const opened = projects.find((p) => p.fsPath === preselectFsPath);
    if (opened) return [opened.fsPath];
    return projects.length === 1 ? [projects[0].fsPath] : [];
  }

  /**
   * The ticks once the solution state was read again: ticks set by hand stay (minus projects that
   * are gone), otherwise they follow who has the package now.
   *
   * @param {{ solution: { projects: Project[] }, selectedId: string | null, preselect?: string,
   *   checked: Set<string>, tickedByHand: boolean }} state
   * @returns {Set<string>}
   */
  function ticksAfterStateChange({ solution, selectedId, preselect, checked, tickedByHand }) {
    if (!tickedByHand) return new Set(defaultTicks(solution.projects, selectedId, preselect));
    const existing = new Set(solution.projects.map((p) => p.fsPath));
    return new Set([...checked].filter((fsPath) => existing.has(fsPath)));
  }

  // @ts-ignore — the namespace is the module boundary between these plain scripts.
  globalThis.CseNugetSelection = { installedVersionInProject, defaultTicks, ticksAfterStateChange };
})();
