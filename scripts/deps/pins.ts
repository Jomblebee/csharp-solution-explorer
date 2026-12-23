// The versions this repository pins but Dependabot cannot see: the Roslyn language server and the
// netcoredbg debugger are downloaded at run time, not npm packages, CodeQL is downloaded by a script
// for developers, and Node.js for development and CI is a plain .nvmrc. Pure: no IO, unit-tested; the
// network and git side lives in update.ts.

export interface Pin {
  /** Short name, also the branch prefix (deps/<name>-<version>). */
  name: "roslyn" | "netcoredbg" | "node" | "codeql";
  /** What it is, for the changelog and the pull request. */
  title: string;
  /** File, relative to the repository root, that holds the version. */
  file: string;
  /** The exported constant holding the version; without one, the whole file is the version. */
  constant?: string;
  /** Whether users notice a new version, so it gets a CHANGELOG entry. */
  changelog: boolean;
  /** Accepted form of a version: an upstream value that does not match is refused. */
  format: RegExp;
  /** Where the new version comes from, for the pull request. */
  source: string;
}

export const PINS: readonly Pin[] = [
  {
    name: "roslyn",
    title: "C# language server (Roslyn)",
    file: "src/languageServer/roslynPackage.ts",
    constant: "ROSLYN_LS_VERSION",
    changelog: true,
    format: /^\d+\.\d+\.\d+-\d+\.\d+\.\d+$/,
    source:
      "the build Microsoft's C# extension pins (`defaults.roslyn` in dotnet/vscode-csharp's package.json on main)",
  },
  {
    name: "netcoredbg",
    title: "netcoredbg debugger",
    file: "src/debug/netcoredbgPackage.ts",
    constant: "NETCOREDBG_VERSION",
    changelog: true,
    format: /^\d+\.\d+\.\d+-\d+$/,
    source: "the latest release of Samsung/netcoredbg",
  },
  {
    name: "node",
    title: "Node.js for development and CI",
    file: ".nvmrc",
    changelog: false,
    format: /^\d+$/,
    source: "the newest LTS major version (nodejs.org/dist/index.json); the extension itself runs in VS Code's own Node",
  },
  {
    name: "codeql",
    title: "CodeQL for the local pull request check",
    file: "scripts/prCheck/codeqlBundle.ts",
    constant: "CODEQL_VERSION",
    changelog: false,
    format: /^\d+\.\d+\.\d+$/,
    source: "the latest bundle of github/codeql-action, which GitHub's own scan uses",
  },
];

const constantPattern = (constant: string): RegExp => new RegExp(`^(export const ${constant} = ")([^"]+)(";)$`, "m");

/** The version a source file pins in `constant`. */
export function readPin(source: string, constant: string): string {
  const match = constantPattern(constant).exec(source);
  if (!match) {
    throw new Error(`no 'export const ${constant} = "…";' found`);
  }
  return match[2];
}

/** The source with `constant` set to `version`. */
export function replacePin(source: string, constant: string, version: string): string {
  readPin(source, constant);
  return source.replace(constantPattern(constant), `$1${version}$3`);
}

/** The version `pin` holds in `content`, the text of its file. */
export function readVersion(pin: Pin, content: string): string {
  return pin.constant ? readPin(content, pin.constant) : content.trim();
}

/** The text of `pin`'s file with the version set to `version`. */
export function writeVersion(pin: Pin, content: string, version: string): string {
  return pin.constant ? replacePin(content, pin.constant, version) : `${version}\n`;
}

/** The newest Node.js major version that is (or was) LTS, from nodejs.org/dist/index.json. */
export function latestLtsMajor(indexJson: string): string {
  const majors = (JSON.parse(indexJson) as { version: string; lts: unknown }[])
    .filter((release) => release.lts)
    .map((release) => Number(/^v(\d+)\./.exec(release.version)?.[1]))
    .filter((major) => Number.isInteger(major));
  if (majors.length === 0) {
    throw new Error("nodejs.org lists no LTS release");
  }
  return String(Math.max(...majors));
}

/** The Roslyn version Microsoft's C# extension pins, from its package.json. */
export function roslynFromVsCodeCSharp(packageJson: string): string {
  const roslyn = (JSON.parse(packageJson) as { defaults?: { roslyn?: unknown } }).defaults?.roslyn;
  if (typeof roslyn !== "string") {
    throw new Error("dotnet/vscode-csharp's package.json has no defaults.roslyn");
  }
  return roslyn;
}

/** Checks an upstream version before it goes into a file, a branch name or a commit. */
export function checkedVersion(pin: Pin, version: string): string {
  if (!pin.format.test(version)) {
    throw new Error(`refusing ${pin.name} version '${version}': it does not look like ${String(pin.format)}`);
  }
  return version;
}

/** The changelog with `entry` (a Markdown list item) added to `### Changed` under `## [Unreleased]`. */
export function addChangedEntry(changelog: string, entry: string): string {
  const start = changelog.search(/^## \[Unreleased\][^\n]*$/m);
  if (start < 0) {
    throw new Error("CHANGELOG.md has no '## [Unreleased]' section");
  }
  const bodyStart = changelog.indexOf("\n", start) + 1;
  const next = changelog.slice(bodyStart).search(/^## /m);
  const bodyEnd = next < 0 ? changelog.length : bodyStart + next;
  let body = changelog.slice(bodyStart, bodyEnd);
  const changed = body.search(/^### Changed[ \t]*$/m);
  if (changed < 0) {
    const existing = body.trim();
    body = `\n${existing ? `${existing}\n\n` : ""}### Changed\n\n${entry}\n\n`;
  } else {
    const after = body.indexOf("\n", changed) + 1;
    const nextSub = body.slice(after).search(/^### /m);
    const end = nextSub < 0 ? body.length : after + nextSub;
    const existing = body.slice(after, end).trim();
    body = `${body.slice(0, after)}\n${existing ? `${existing}\n\n` : ""}${entry}\n\n${body.slice(end)}`;
  }
  return changelog.slice(0, bodyStart) + body + changelog.slice(bodyEnd);
}
