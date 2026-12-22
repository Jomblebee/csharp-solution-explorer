// @ts-check
// The Error List's entries as the extension sends them (packEntries in src/errorList/errorListEntries.ts),
// turned back into the rows main.js works with. A large repository has tens of thousands of entries
// in far fewer files and rules, so a file's paths and a rule's help page travel once, and each entry
// is a few numbers and its message: a fraction of the text VS Code has to serialize per refresh.
//
// Plain script like the others; also loaded by the unit tests, so it only touches `globalThis`.

(function () {
  "use strict";

  /** Values per entry in `rows`: id, file, rule, tool, severity, line, column, description, flags. */
  const STRIDE = 9;
  const SEVERITIES = /** @type {const} */ (["error", "warning", "message"]);

  /**
   * @param {{ files: string[][], rules: (string | null)[][], tools: string[], rows: (string | number)[] }} packed
   */
  function unpackEntries(packed) {
    const { files, rules, tools, rows } = packed;
    const entries = new Array(rows.length / STRIDE);
    for (let i = 0, r = 0; r < rows.length; i++, r += STRIDE) {
      const [uri, fsPath, file, project, path] = files[/** @type {number} */ (rows[r + 1])];
      const [code, helpUrl, category] = rules[/** @type {number} */ (rows[r + 2])];
      const flags = /** @type {number} */ (rows[r + 8]);
      entries[i] = {
        id: rows[r],
        severity: SEVERITIES[/** @type {number} */ (rows[r + 4])],
        code,
        helpUrl: helpUrl ?? undefined,
        description: rows[r + 7],
        project,
        file,
        fsPath,
        uri,
        line: rows[r + 5],
        column: rows[r + 6],
        category,
        tool: tools[/** @type {number} */ (rows[r + 3])],
        path,
        fromBuild: (flags & 1) !== 0,
        canSuppress: (flags & 2) !== 0,
      };
    }
    return entries;
  }

  /** @type {any} */ (globalThis).CseErrorListPacked = { STRIDE, unpackEntries };
})();
