// A Visual-Studio-style "fast up-to-date check" for the build before a debug start.
//
// `dotnet build` already compiles only what changed, but deciding that costs a full MSBuild run:
// every project in the reference graph is evaluated, restored and checked file by file. On a large
// solution that is several seconds on every F5, even when nothing was touched since the last build.
// This answers the cheaper question first — "has any input file changed since the last successful
// build this session started?" — by comparing modification times, and lets the caller skip the
// build only when the answer is a confident no.
//
// The rule throughout is: when in doubt, build. A skipped build that should have run means debugging
// stale code, which is far worse than a slow start, so every situation this cannot see through —
// inputs outside the project directories, paths built from MSBuild properties, unreadable files,
// symlinked directories — returns `stale` with the reason, and the caller builds as before.
//
// Pure apart from `node:fs` reads, so it stays unit-testable against real temp directories.

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { minimatch } from "minimatch";
import { isBuildOutputDirName } from "../solutionExplorer/buildOutputDirs.js";
import { parseProjectReferences } from "../solutionExplorer/parsers/csprojReader.js";

export type FreshnessVerdict =
  | { kind: "upToDate"; projects: number; entriesChecked: number }
  | { kind: "stale"; reason: string };

/**
 * Slack subtracted from the recorded build start. A file saved shortly before the build started was
 * already part of that build, so this only ever causes an extra build — never a missed one — and it
 * absorbs coarse timestamp granularity on file systems that round modification times.
 */
export const MTIME_SLACK_MS = 2000;

/** Above this many files and directories the check gives up and builds, rather than stall F5. */
export const MAX_ENTRIES = 200_000;

/**
 * Directories that hold tool state, never build input. Build output (`bin`, `obj` and their
 * `bin.<suffix>`/`obj.<suffix>` variants) is skipped as well, see `isBuildOutputDirName`.
 */
const SKIPPED_DIRECTORIES = new Set([".git", ".vs", ".idea", "node_modules", "testresults"]);

/**
 * Files MSBuild, NuGet or the compiler pick up from the project directory or any ancestor of it.
 * Compared lower-case, since NuGet accepts any casing of nuget.config.
 */
const ANCESTOR_INPUTS = new Set([
  "directory.build.props",
  "directory.build.targets",
  "directory.build.rsp",
  "directory.packages.props",
  "directory.solution.props",
  "directory.solution.targets",
  "global.json",
  "nuget.config",
  ".editorconfig",
  ".globalconfig",
]);

/** Item types whose `Include` names packages, namespaces or assemblies rather than files. */
const NON_FILE_ITEMS = new Set([
  "PackageReference",
  "PackageVersion",
  "GlobalPackageReference",
  "FrameworkReference",
  "Using",
  "InternalsVisibleTo",
  "AssemblyAttribute",
  "ProjectCapability",
  "SupportedPlatform",
  "RuntimeHostConfigurationOption",
  "TrimmerRootAssembly",
  "Folder",
]);

/** Properties naming build output locations — paths the build writes rather than reads. */
const OUTPUT_PROPERTIES =
  /^(Base)?(Output|Intermediate(Output)?)(Path|Dir)$|^(PublishDir|PackageOutputPath|DocumentationFile|ArtifactsPath|OutDir)$/i;

/** A path-like value pointing at (or above) a parent directory, or an absolute path. */
const PARENT_SEGMENT = /(^|[\\/])\.\.([\\/]|$)/;

/**
 * What a successful build saw: when it started, and every input file it had. The file list is what
 * catches a deleted or newly added source file, which no remaining file's timestamp would show.
 */
export interface BuildSnapshot {
  startedMs: number;
  inputs: string[];
}

/**
 * Answers whether the project at `targetFsPath` and everything it references can skip its build,
 * given the snapshot of its last successful build. `undefined` — no build recorded — is always stale.
 */
export async function checkBuildFreshness(
  targetFsPath: string,
  last: BuildSnapshot | Unsnapshottable | undefined,
): Promise<FreshnessVerdict> {
  if (last === undefined) {
    return stale("no successful build of this project was recorded in this session");
  }
  if ("reason" in last) {
    return stale(last.reason);
  }
  try {
    const scan = await scanInputs(targetFsPath, last.startedMs - MTIME_SLACK_MS);
    if ("reason" in scan) {
      return stale(scan.reason);
    }
    const before = new Set(last.inputs);
    const added = scan.inputs.find((f) => !before.has(f));
    if (added !== undefined) {
      return stale(`${added} was added`);
    }
    if (scan.inputs.length !== before.size) {
      const now = new Set(scan.inputs);
      return stale(`${last.inputs.find((f) => !now.has(f)) ?? "an input file"} was removed`);
    }
    return { kind: "upToDate", projects: scan.projects, entriesChecked: scan.entries };
  } catch (err) {
    return stale(`the check itself failed (${err instanceof Error ? err.message : String(err)})`);
  }
}

/** Why a build's inputs could not be pinned down, so every following start has to build. */
export interface Unsnapshottable {
  reason: string;
}

/**
 * Records the inputs of a build that just succeeded — or, when they cannot be determined, the
 * reason, which then makes every following check build and say why.
 */
export async function snapshotInputs(
  targetFsPath: string,
  startedMs: number,
): Promise<BuildSnapshot | Unsnapshottable> {
  try {
    const scan = await scanInputs(targetFsPath, Number.POSITIVE_INFINITY);
    return "reason" in scan ? scan : { startedMs, inputs: scan.inputs };
  } catch (err) {
    return { reason: `its inputs could not be listed (${err instanceof Error ? err.message : String(err)})` };
  }
}

interface Scan {
  /** Every input file, absolute and sorted. */
  inputs: string[];
  projects: number;
  entries: number;
}

/**
 * Collects every input file of the project graph, or the reason the graph cannot be pinned down —
 * which includes the first input found to be newer than `threshold`.
 */
async function scanInputs(targetFsPath: string, threshold: number): Promise<Scan | { reason: string }> {
  const graph = await collectGraph(targetFsPath);
  if ("reason" in graph) {
    return graph;
  }

  const counter = { entries: 0 };
  const inputs = new Set<string>();
  const extraFiles = new Set<string>(graph.extraFiles);
  const softFiles = new Set<string>(graph.softFiles);
  const outsideDirs = [...graph.dirs];
  /** Item patterns from props/targets files, which MSBuild resolves relative to each project. */
  const sharedPatterns: string[] = [];

  const ancestorDirs = new Set<string>();
  for (const project of graph.projects) {
    for (let dir = path.dirname(project); ; dir = path.dirname(dir)) {
      ancestorDirs.add(dir);
      if (path.dirname(dir) === dir) {
        break;
      }
    }
  }
  for (const dir of ancestorDirs) {
    for (const file of await ancestorInputsIn(dir)) {
      extraFiles.add(file);
    }
  }

  // Ancestor props/targets files are scanned like project files, since they can pull in more.
  const scanned = new Set<string>();
  for (let pending = [...extraFiles]; pending.length > 0; ) {
    const file = pending.pop()!;
    if (scanned.has(file) || !/\.(props|targets)$/i.test(file)) {
      continue;
    }
    scanned.add(file);
    const outside = await outsideReferences(file);
    if ("reason" in outside) {
      return outside;
    }
    for (const f of outside.files) {
      if (!extraFiles.has(f)) {
        extraFiles.add(f);
        pending.push(f);
      }
    }
    outside.softFiles.forEach((f) => softFiles.add(f));
    outsideDirs.push(...outside.dirs);
    sharedPatterns.push(...outside.patterns);
  }

  for (const file of extraFiles) {
    counter.entries++;
    const changed = await changedSince(file, threshold);
    if (changed) {
      return { reason: changed };
    }
    inputs.add(file);
  }
  for (const file of softFiles) {
    counter.entries++;
    const stat = await fs.stat(file).catch(() => undefined);
    if (stat?.isFile()) {
      if (stat.mtimeMs > threshold) {
        return { reason: `${file} changed` };
      }
      inputs.add(file);
    }
  }

  // Each project directory on its own, with its own item patterns; a directory that is itself
  // another project of the graph is left to that project's own walk.
  const projectDirs = new Set(graph.projects.map((p) => path.dirname(p)));
  for (const project of graph.projects) {
    const dir = path.dirname(project);
    const isInput = inputFilter([...(graph.patterns.get(project) ?? []), ...sharedPatterns]);
    const problem = await walk(dir, dir, threshold, counter, inputs, isInput, projectDirs).catch(
      () => `${dir} could not be read`,
    );
    if (problem) {
      return { reason: problem };
    }
  }
  // Outside directories reached by a wildcard: everything there may be matched, so all of it counts.
  for (const dir of topmostDirectories(outsideDirs)) {
    const problem = await walk(dir, dir, threshold, counter, inputs, () => true, new Set()).catch(
      () => `${dir} is referenced but could not be read`,
    );
    if (problem) {
      return { reason: problem };
    }
  }

  return { inputs: [...inputs].sort(), projects: graph.projects.length, entries: counter.entries };
}

function stale(reason: string): FreshnessVerdict {
  return { kind: "stale", reason };
}

interface Graph {
  projects: string[];
  /** Item patterns per project file. */
  patterns: Map<string, string[]>;
  /** Files outside the project directories that a project names explicitly. */
  extraFiles: string[];
  /** Outside paths taken from properties: compared only when they turn out to be existing files. */
  softFiles: string[];
  /** Outside directories reached by wildcard includes. */
  dirs: string[];
}

/** What an MSBuild file pulls in from outside its own directory tree. */
export interface OutsideReferences {
  /** Item includes and imports: must exist, and their timestamps count. */
  files: string[];
  /** Path-valued properties/metadata: counted only if they name an existing regular file. */
  softFiles: string[];
  /** Outside directories a wildcard reaches into: every file there counts as input. */
  dirs: string[];
  /** Item patterns inside the project, relative to it, e.g. `_Data/Messages/**`. */
  patterns: string[];
}

/** The target plus every transitively referenced project, or the reason the graph is unknowable. */
async function collectGraph(targetFsPath: string): Promise<Graph | { reason: string }> {
  const projects: string[] = [];
  const extraFiles: string[] = [];
  const softFiles: string[] = [];
  const dirs: string[] = [];
  const patterns = new Map<string, string[]>();
  const pending = [path.resolve(targetFsPath)];
  const seen = new Set<string>();

  while (pending.length > 0) {
    const project = pending.pop()!;
    if (seen.has(project)) {
      continue;
    }
    seen.add(project);

    let text: string;
    try {
      text = await fs.readFile(project, "utf8");
    } catch {
      return { reason: `${path.basename(project)} could not be read` };
    }
    projects.push(project);

    for (const ref of parseProjectReferences(text)) {
      if (ref.relativePath.includes("$(")) {
        return { reason: `${path.basename(project)} references a project through an MSBuild property` };
      }
      pending.push(path.resolve(path.dirname(project), ref.relativePath));
    }

    const outside = outsideReferencesIn(project, text);
    if ("reason" in outside) {
      return outside;
    }
    extraFiles.push(...outside.files);
    softFiles.push(...outside.softFiles);
    dirs.push(...outside.dirs);
    patterns.set(project, outside.patterns);
  }
  return { projects, patterns, extraFiles, softFiles, dirs };
}

async function outsideReferences(file: string): Promise<OutsideReferences | { reason: string }> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    return { reason: `${path.basename(file)} could not be read` };
  }
  return outsideReferencesIn(file, text);
}

/**
 * Inputs an MSBuild file pulls in from outside its own directory tree. Explicit files are returned
 * so their timestamps get checked, and the fixed part of an outside wildcard as a directory to walk.
 * Simple properties the file defines itself (plain paths, or paths below its own directory) are
 * resolved; paths into the build's own output are skipped as generated. Anything else built from
 * MSBuild properties or item lists makes the whole check give up.
 *
 * Exported for tests.
 */
export function outsideReferencesIn(file: string, text: string): OutsideReferences | { reason: string } {
  const dir = path.dirname(file);
  const name = path.basename(file);
  const isProjectFile = /proj$/i.test(file);
  const files: string[] = [];
  const softFiles: string[] = [];
  const dirs: string[] = [];
  const patterns: string[] = [];
  const body = stripXmlComments(text);
  const properties = simpleProperties(body, isProjectFile);

  /** `update` only marks files inside as inputs; `item` also follows paths outside; `import` is never a pattern. */
  const check = (
    value: string,
    what: string,
    into: string[],
    mode: "item" | "update" | "import" | "property" = "item",
  ): { reason: string } | undefined => {
    for (const raw of value.split(";")) {
      let part = raw.trim().replace(/\\/g, "/");
      if (part === "") {
        continue;
      }
      // The standard way to chain Directory.Build.props/targets upwards. Those ancestor files are
      // checked by name anyway, so the import adds nothing unknown.
      const above = /GetPathOfFileAbove\(\s*'([^']+)'/.exec(part)?.[1];
      if (above !== undefined && ANCESTOR_INPUTS.has(above.toLowerCase())) {
        continue;
      }
      // Something the build generates into its own output, e.g. $(IntermediateOutputPath)Foo.g.cs:
      // produced from inputs that are checked, not an input itself.
      if (GENERATED_PREFIX.test(part)) {
        continue;
      }
      part = substitute(part, properties);
      if (part.includes("$(") || part.includes("@(")) {
        return { reason: `${name} names ${what} through an MSBuild property (${raw.trim()})` };
      }
      const isAbsolute = path.isAbsolute(part) || /^[A-Za-z]:\//.test(part);
      if (!isAbsolute && !PARENT_SEGMENT.test(part)) {
        // Inside the directory that gets walked anyway; an item pattern there marks which of its
        // files count as build input.
        if (mode === "item" || mode === "update") {
          patterns.push(part.replace(/^\.\//, ""));
        }
        continue;
      }
      if (mode === "update") {
        continue; // Update only touches items that already exist; it adds nothing from outside
      }
      const wildcard = part.search(/[*?]/);
      if (wildcard >= 0) {
        // Walk the fixed part in front of the first wildcard: a superset of what the pattern matches.
        const base = part.slice(0, part.lastIndexOf("/", wildcard) + 1) || ".";
        dirs.push(path.resolve(dir, base));
        continue;
      }
      into.push(path.resolve(dir, part));
    }
    return undefined;
  };

  // Item includes, e.g. <Compile Include="..\Shared\Foo.cs" />, and <Import Project="..." />.
  for (const m of body.matchAll(/<([A-Za-z_][\w.-]*)\b([^>]*?)\/?>/g)) {
    const element = m[1];
    const attrs = m[2];
    if (element === "ProjectReference" || NON_FILE_ITEMS.has(element)) {
      continue;
    }
    for (const attr of ["Include", "Update", "Project"]) {
      const value = new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`).exec(attrs)?.[1];
      if (value !== undefined) {
        const mode = element === "Import" ? "import" : attr === "Update" ? "update" : attr === "Project" ? "import" : "item";
        const problem = check(value, element === "Import" ? "an import" : `a ${element} item`, files, mode);
        if (problem) {
          return problem;
        }
      }
    }
  }

  // Path-valued properties and metadata, e.g. <ApplicationIcon>..\app.ico</ApplicationIcon> or
  // <HintPath>..\lib\Foo.dll</HintPath>. Only values that actually leave the directory matter.
  for (const m of body.matchAll(/<([A-Za-z_][\w.-]*)\b[^>]*>([^<]+)<\/\1>/g)) {
    if (OUTPUT_PROPERTIES.test(m[1])) {
      continue; // where the build writes, not what it reads
    }
    const value = m[2].trim();
    if (value.includes("\n") || !(PARENT_SEGMENT.test(value.replace(/\\/g, "/")) || path.isAbsolute(value))) {
      continue;
    }
    if (value.includes("$(") || value.includes("@(")) {
      continue; // a property pointing somewhere else; only items and imports are treated as inputs
    }
    if (/[*?]/.test(value) || value.endsWith("/") || value.endsWith("\\")) {
      continue; // a directory or pattern held in a property; items using it are checked above
    }
    const problem = check(value, `a ${m[1]} path`, softFiles, "property");
    if (problem) {
      return problem;
    }
  }

  return { files, softFiles, dirs, patterns };
}

/** Item paths rooted in the build's own output folders. */
const GENERATED_PREFIX = /^\$\((Base)?(IntermediateOutputPath|OutputPath)|^\$\((OutDir|IntDir|ProjectIntermediateOutputPath)\)/;

/**
 * Properties this file defines with a value that is a plain path, or a path below the file's own
 * directory (`$(MSBuildThisFileDirectory)`, and `$(MSBuildProjectDirectory)` in a project file),
 * possibly built from other such properties. A property defined twice with different values is left
 * out, since which one wins depends on conditions this does not evaluate.
 */
/**
 * Removes XML comments. Repeats until nothing changes, so removing one comment cannot leave the
 * pieces of another behind (`<!<!-- -->-- -->`).
 *
 * Exported for tests.
 */
export function stripXmlComments(text: string): string {
  let current = text;
  for (;;) {
    const next = current.replace(/<!--[\s\S]*?-->/g, "");
    if (next === current) {
      return next;
    }
    current = next;
  }
}

function simpleProperties(body: string, isProjectFile: boolean): Map<string, string> {
  const raw = new Map<string, string | null>();
  for (const m of body.matchAll(/<([A-Za-z_][\w.-]*)(\s[^>]*)?>([^<]*)<\/\1>/g)) {
    const value = m[3].trim();
    const prior = raw.get(m[1]);
    raw.set(m[1], prior === undefined || prior === value ? value : null);
  }
  const resolved = new Map<string, string>([["MSBuildThisFileDirectory", "./"]]);
  if (isProjectFile) {
    resolved.set("MSBuildProjectDirectory", ".");
  }
  // A few passes resolve properties built from earlier ones; anything left over stays unresolved.
  for (let pass = 0; pass < 4; pass++) {
    for (const [key, value] of raw) {
      if (value === null || resolved.has(key)) {
        continue;
      }
      const candidate = substitute(value.replace(/\\/g, "/"), resolved);
      if (!candidate.includes("$(") && !candidate.includes("@(") && !candidate.includes("%(")) {
        resolved.set(key, candidate);
      }
    }
  }
  return resolved;
}

function substitute(value: string, properties: Map<string, string>): string {
  return value.replace(/\$\(([A-Za-z_][\w.-]*)\)/g, (whole, key: string) => properties.get(key) ?? whole);
}

async function ancestorInputsIn(dir: string): Promise<string[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return [];
  }
  return entries.filter((e) => ANCESTOR_INPUTS.has(e.toLowerCase())).map((e) => path.join(dir, e));
}

/** The reason `file` makes the build stale, or undefined when it is older than `threshold`. */
async function changedSince(file: string, threshold: number): Promise<string | undefined> {
  try {
    const stat = await fs.stat(file);
    return stat.mtimeMs > threshold ? `${file} changed` : undefined;
  } catch {
    return `${file} is referenced but could not be found`;
  }
}

/** Drops directories nested inside another one in the list, so nothing is walked twice. */
export function topmostDirectories(dirs: string[]): string[] {
  const unique = [...new Set(dirs.map((d) => path.resolve(d)))].sort((a, b) => a.length - b.length);
  const kept: string[] = [];
  for (const dir of unique) {
    if (!kept.some((k) => dir === k || dir.startsWith(k.endsWith(path.sep) ? k : k + path.sep))) {
      kept.push(dir);
    }
  }
  return kept;
}

/**
 * File extensions MSBuild, the Razor SDK or the Web SDK pick up as build input by default. Anything
 * else in a project directory — logs, databases, runtime data an app writes next to itself — only
 * counts when a project item names it (see `inputFilter`), the way Visual Studio's own up-to-date
 * check only looks at evaluated items.
 */
const INPUT_EXTENSIONS = new Set([
  ".cs",
  ".vb",
  ".fs",
  ".fsi",
  ".razor",
  ".cshtml",
  // Scoped CSS and collocated JS modules (Component.razor.css / .razor.js) are static web assets
  // the Razor SDK bundles even outside wwwroot.
  ".css",
  ".js",
  ".mjs",
  // Compiled by common NuGet build tools (Microsoft.TypeScript.MSBuild, Sass/LESS compilers) from
  // default globs the project file never names.
  ".ts",
  ".tsx",
  ".scss",
  ".sass",
  ".less",
  ".vbhtml",
  ".resx",
  ".json",
  ".config",
  ".xaml",
  ".axaml",
  ".props",
  ".targets",
  ".csproj",
  ".vbproj",
  ".fsproj",
  ".projitems",
  ".shproj",
  ".editorconfig",
  ".globalconfig",
  ".ruleset",
  ".snk",
  ".ico",
  ".manifest",
  ".settings",
  ".tt",
  ".proto",
  ".licx",
]);

/** A test for "is this file (relative to its project directory, `/`-separated) a build input?". */
function inputFilter(patterns: string[]): (relative: string) => boolean {
  const nocase = process.platform === "win32";
  const globs = patterns.map((p) => p.replace(/\\/g, "/"));
  return (relative) => {
    if (INPUT_EXTENSIONS.has(path.extname(relative).toLowerCase())) {
      return true;
    }
    if (/(^|\/)wwwroot\//i.test(relative)) {
      return true; // static web assets: every file there ships
    }
    return globs.some((g) => minimatch(relative, g, { dot: true, nocase }));
  };
}

/**
 * Walks `dir` and adds every input file to `inputs`, returning the reason to build when an input is
 * newer than `threshold` (or cannot be checked). Directories in `skip` belong to another walk.
 */
async function walk(
  root: string,
  dir: string,
  threshold: number,
  counter: { entries: number },
  inputs: Set<string>,
  isInput: (relative: string) => boolean,
  skip: Set<string>,
): Promise<string | undefined> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (++counter.entries > MAX_ENTRIES) {
      return `more than ${MAX_ENTRIES} files to compare`;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name.toLowerCase()) || isBuildOutputDirName(entry.name) || skip.has(full)) {
        continue;
      }
      const problem = await walk(root, full, threshold, counter, inputs, isInput, skip);
      if (problem) {
        return problem;
      }
      continue;
    }
    const relative = path.relative(root, full).split(path.sep).join("/");
    if (entry.isSymbolicLink()) {
      const target = await fs.stat(full).catch(() => undefined);
      if (!target || target.isDirectory()) {
        return `${full} is a symbolic link the check does not follow`;
      }
    }
    if (!isInput(relative)) {
      continue;
    }
    const stat = await fs.stat(full);
    if (stat.mtimeMs > threshold) {
      return `${full} changed`;
    }
    inputs.add(full);
  }
  return undefined;
}

/**
 * The snapshot of the last successful build of each (project, configuration, framework). In memory
 * only: a reloaded window builds once before trusting the check again, the conservative default.
 */
export class BuildStamps {
  private readonly snapshots = new Map<string, BuildSnapshot | Unsnapshottable>();

  private static key(project: string, configuration: string, framework: string | undefined): string {
    return `${path.resolve(project)}|${configuration}|${framework ?? ""}`;
  }

  get(project: string, configuration: string, framework: string | undefined): BuildSnapshot | Unsnapshottable | undefined {
    return this.snapshots.get(BuildStamps.key(project, configuration, framework));
  }

  record(
    project: string,
    configuration: string,
    framework: string | undefined,
    snapshot: BuildSnapshot | Unsnapshottable,
  ): void {
    this.snapshots.set(BuildStamps.key(project, configuration, framework), snapshot);
  }

  clear(): void {
    this.snapshots.clear();
  }
}
