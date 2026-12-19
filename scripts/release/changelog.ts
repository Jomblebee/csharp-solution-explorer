// Pure CHANGELOG logic for the release flow, kept free of I/O so it is unit-tested
// (test/scripts/releaseChangelog.test.ts). The CHANGELOG follows Keep a Changelog: one
// `## [Unreleased]` section with `### Added` / `### Changed` / `### Fixed` / … subsections, and one
// `## [x.y.z] - YYYY-MM-DD` section per release below it.

export type Bump = "major" | "minor" | "patch";

const UNRELEASED = "## [Unreleased]";
const VERSION = /^\d+\.\d+\.\d+$/;

/** The subsections of `[Unreleased]` that contain at least one entry, e.g. `["Added", "Fixed"]`. */
export function unreleasedKinds(changelog: string): string[] {
  const body = sectionBody(changelog, UNRELEASED);
  if (body === undefined) {
    throw new Error("CHANGELOG.md has no '## [Unreleased]' section.");
  }
  const kinds: string[] = [];
  for (const part of body.split(/^### /m).slice(1)) {
    const [heading, ...rest] = part.split("\n");
    if (rest.some((line) => /^\s*- \S/.test(line))) {
      kinds.push(heading.trim());
    }
  }
  return kinds;
}

/**
 * The bump the unreleased entries call for: an entry marked `**Breaking:**` (or `**Breaking**`) →
 * major; anything added, changed, deprecated or removed → minor; only fixes and security fixes →
 * patch. Throws when there is nothing to release.
 */
export function bumpFor(changelog: string): Bump {
  const kinds = unreleasedKinds(changelog);
  if (kinds.length === 0) {
    throw new Error("The '[Unreleased]' section has no entries: there is nothing to release.");
  }
  if (/\*\*Breaking:?\*\*/i.test(sectionBody(changelog, UNRELEASED) ?? "")) {
    return "major";
  }
  return kinds.some((kind) => ["Added", "Changed", "Deprecated", "Removed"].includes(kind)) ? "minor" : "patch";
}

export function nextVersion(current: string, bump: Bump): string {
  if (!VERSION.test(current)) {
    throw new Error(`'${current}' is not a plain x.y.z version.`);
  }
  const [major, minor, patch] = current.split(".").map(Number);
  switch (bump) {
    case "major":
      return `${major + 1}.0.0`;
    case "minor":
      return `${major}.${minor + 1}.0`;
    case "patch":
      return `${major}.${minor}.${patch + 1}`;
  }
}

/** Turns `[Unreleased]` into `[version] - date` and opens a new, empty `[Unreleased]` above it. */
export function releaseChangelog(changelog: string, version: string, date: string): string {
  if (!VERSION.test(version)) {
    throw new Error(`'${version}' is not a plain x.y.z version.`);
  }
  if (sectionBody(changelog, `## [${version}]`) !== undefined) {
    throw new Error(`CHANGELOG.md already has a section for ${version}.`);
  }
  if (!changelog.includes(`${UNRELEASED}\n`)) {
    throw new Error("CHANGELOG.md has no '## [Unreleased]' section.");
  }
  return changelog.replace(`${UNRELEASED}\n`, `${UNRELEASED}\n\n## [${version}] - ${date}\n`);
}

/** The entries of the `[version]` section, for the GitHub release body; undefined when missing. */
export function releaseNotes(changelog: string, version: string): string | undefined {
  const body = sectionBody(changelog, `## [${version}]`);
  return body?.trim();
}

/** The text between the `## ` heading starting with `heading` and the next `## ` heading. */
function sectionBody(changelog: string, heading: string): string | undefined {
  const lines = changelog.split("\n");
  const start = lines.findIndex((line) => line === heading || line.startsWith(`${heading} `));
  if (start === -1) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}
