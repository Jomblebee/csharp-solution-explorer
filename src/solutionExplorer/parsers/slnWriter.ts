const PROJECT_HEADER_PATTERN =
  /^Project\("(\{[0-9A-Fa-f-]+\})"\)\s*=\s*"([^"]+)",\s*"([^"]+)",\s*"(\{[0-9A-Fa-f-]+\})"\s*$/i;

/**
 * Removes the `Project(...)` ... `EndProject` block for the given GUID, along with
 * its `{guid}.*` lines in `GlobalSection(ProjectConfigurationPlatforms)` and its
 * `{guid} = {parentGuid}` line in `GlobalSection(NestedProjects)`. Leaves the rest of
 * the file (including the original line-ending style) untouched.
 */
export function removeProjectEntry(slnText: string, projectGuid: string): string {
  const newline = slnText.includes("\r\n") ? "\r\n" : "\n";
  const lines = slnText.split(/\r\n|\n/);

  const headerIndex = lines.findIndex((line) => {
    const match = PROJECT_HEADER_PATTERN.exec(line.trim());
    return match?.[4] === projectGuid;
  });

  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i === headerIndex) {
      // Skip every line through the matching EndProject (blocks don't nest).
      while (i < lines.length && lines[i].trim() !== "EndProject") {
        i++;
      }
      continue;
    }

    const trimmed = lines[i].trim();
    if (trimmed.startsWith(`${projectGuid}.`) || trimmed.startsWith(`${projectGuid} =`)) {
      continue;
    }

    result.push(lines[i]);
  }

  return result.join(newline);
}

/**
 * Updates the `name` and `relativePath` fields of the `Project(...)` header line for
 * the given GUID, leaving the type GUID, project GUID, and surrounding file untouched.
 */
export function renameProjectEntry(
  slnText: string,
  projectGuid: string,
  newName: string,
  newRelativePath: string,
): string {
  const newline = slnText.includes("\r\n") ? "\r\n" : "\n";
  const lines = slnText.split(/\r\n|\n/);

  const updated = lines.map((line) => {
    const match = PROJECT_HEADER_PATTERN.exec(line.trim());
    if (match?.[4] !== projectGuid) {
      return line;
    }

    const indent = line.slice(0, line.indexOf("Project("));
    return `${indent}Project("${match[1]}") = "${newName}", "${newRelativePath}", "${match[4]}"`;
  });

  return updated.join(newline);
}

/**
 * Adds a new `Project(...)` ... `EndProject` block for a project or solution folder.
 * Inserts it before the first `Global` section (or at the end if no Global section exists).
 */
export function addProjectEntry(
  slnText: string,
  typeGuid: string,
  name: string,
  relativePath: string,
  projectGuid: string,
): string {
  const newline = slnText.includes("\r\n") ? "\r\n" : "\n";
  const globalIndex = slnText.search(/^[ \t]*Global[ \t]*$/m);

  const projectBlock = `Project("${typeGuid}") = "${name}", "${relativePath}", "${projectGuid}"${newline}EndProject`;

  if (globalIndex === -1) {
    return slnText + newline + projectBlock;
  }

  return slnText.slice(0, globalIndex) + projectBlock + newline + newline + slnText.slice(globalIndex);
}

/**
 * Where the line that ends the global section starts, with its indentation. Two searches one after the
 * other, so that a section that is never closed does not make them backtrack.
 */
function globalSectionEnd(slnText: string, name: string, when: string): number | undefined {
  const header = new RegExp(`GlobalSection\\(${name}\\)\\s*=\\s*${when}`, "i").exec(slnText);
  if (!header) {
    return undefined;
  }
  const end = /EndGlobalSection/gi;
  end.lastIndex = header.index + header[0].length;
  let at = end.exec(slnText)?.index;
  while (at !== undefined && (slnText[at - 1] === " " || slnText[at - 1] === "\t")) {
    at--;
  }
  return at;
}

/**
 * Adds lines at the end of the given global section, or creates the section at the end of `Global`.
 * Leaves the rest of the file, its indentation included, untouched.
 */
function addToGlobalSection(slnText: string, name: string, when: string, lines: string[]): string {
  const newline = slnText.includes("\r\n") ? "\r\n" : "\n";
  const added = lines.map((line) => `\t\t${line}${newline}`).join("");
  const at = globalSectionEnd(slnText, name, when);
  if (at !== undefined) {
    return slnText.slice(0, at) + added + slnText.slice(at);
  }

  const endGlobal = /^[ \t]*EndGlobal\s*$/m.exec(slnText);
  if (!endGlobal) {
    throw new Error("Could not find EndGlobal in solution file");
  }
  const created = `\tGlobalSection(${name}) = ${when}${newline}${added}\tEndGlobalSection${newline}`;
  return slnText.slice(0, endGlobal.index) + created + slnText.slice(endGlobal.index);
}

/**
 * Adds a nesting relation `{childGuid} = {parentGuid}` to the `GlobalSection(NestedProjects)` block.
 * Creates the section if it doesn't exist.
 */
export function addNestedProjectRelation(slnText: string, childGuid: string, parentGuid: string): string {
  return addToGlobalSection(slnText, "NestedProjects", "preSolution", [`${childGuid} = ${parentGuid}`]);
}

/**
 * Adds `ActiveCfg` and `Build.0` entries for the given project GUID to
 * `GlobalSection(ProjectConfigurationPlatforms) = postSolution`, one pair per configuration
 * (e.g. `Debug|Any CPU`). Creates the section before the closing `EndGlobal` if it doesn't exist.
 */
export function addProjectConfigurationPlatforms(
  slnText: string,
  projectGuid: string,
  configs: string[],
): string {
  if (configs.length === 0) {
    return slnText;
  }

  const lines = configs.flatMap((cfg) => [
    `${projectGuid}.${cfg}.ActiveCfg = ${cfg}`,
    `${projectGuid}.${cfg}.Build.0 = ${cfg}`,
  ]);
  return addToGlobalSection(slnText, "ProjectConfigurationPlatforms", "postSolution", lines);
}

/**
 * Removes the nesting relation for the given child GUID from `GlobalSection(NestedProjects)`.
 * Does nothing if the child is not nested or if the section doesn't exist.
 */
export function removeNestedProjectRelation(slnText: string, childGuid: string): string {
  const newline = slnText.includes("\r\n") ? "\r\n" : "\n";
  if (globalSectionEnd(slnText, "NestedProjects", "preSolution") === undefined) {
    return slnText;
  }

  const lines = slnText.split(/\r\n|\n/);
  const updated = lines.filter((line) => {
    const trimmed = line.trim();
    return !trimmed.startsWith(`${childGuid} =`);
  });

  return updated.join(newline);
}
