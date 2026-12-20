// Builds the exclude glob used whenever the extension scans the workspace for solutions, projects or
// global.json. Kept free of `vscode` so it can be unit-tested; `solutionDiscovery.ts` is the shell
// that reads the settings and calls `findFiles`.

/** Always skipped: build output, package caches and VCS/IDE metadata never hold a solution to show. */
export const DEFAULT_DISCOVERY_EXCLUDES: readonly string[] = [
  "**/node_modules/**",
  "**/bin/**",
  "**/obj/**",
  // A repository that gives each environment its own build output (obj.devcontainer/, bin.devcontainer/).
  "**/bin.*/**",
  "**/obj.*/**",
  "**/.git/**",
  "**/.vs/**",
];

/**
 * Combines the built-in defaults, `csharpSolutionExplorer.solutionDiscovery.exclude` and the enabled
 * entries of `files.exclude` into one glob for `workspace.findFiles`.
 *
 * Passing an explicit exclude to `findFiles` switches off VS Code's own `files.exclude` handling, so
 * it has to be folded in here. Only entries set to `true` count: the `{ "when": … }` sibling form
 * cannot be expressed as a plain glob, and `false` is how a user re-enables a default.
 *
 * `findFiles` takes a single `{a,b}` group and its glob engine does not support nested braces, so each
 * pattern's own braces are expanded first. A pattern that names a folder (`artifacts`,
 * `**\/.claude/worktrees`) also gets a `/**` twin so everything below it is skipped, matching how
 * `files.exclude` treats folders.
 */
export function buildDiscoveryExcludeGlob(userExcludes: unknown, filesExclude: unknown): string {
  const patterns = new Set<string>();
  const add = (raw: string): void => {
    for (const expanded of expandBraces(normalizePattern(raw))) {
      if (!expanded) {
        continue;
      }
      patterns.add(expanded);
      if (!expanded.endsWith("/**")) {
        patterns.add(`${expanded}/**`);
      }
    }
  };

  for (const pattern of DEFAULT_DISCOVERY_EXCLUDES) {
    patterns.add(pattern);
  }
  if (Array.isArray(userExcludes)) {
    for (const pattern of userExcludes) {
      if (typeof pattern === "string") {
        add(pattern);
      }
    }
  }
  if (filesExclude && typeof filesExclude === "object" && !Array.isArray(filesExclude)) {
    for (const [pattern, enabled] of Object.entries(filesExclude)) {
      if (enabled === true) {
        add(pattern);
      }
    }
  }

  return `{${[...patterns].join(",")}}`;
}

/** Trims, turns `\` into `/`, and drops a leading `./` and any trailing `/`. */
function normalizePattern(pattern: string): string {
  return pattern
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
}

/**
 * Expands brace groups into the patterns they stand for: `**\/*.{sln,slnx}` → `**\/*.sln`,
 * `**\/*.slnx`. Nested groups are expanded too. An unbalanced `{` is kept as a literal character.
 */
export function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf("{");
  if (open < 0) {
    return [pattern];
  }

  let depth = 0;
  let close = -1;
  const commas: number[] = [];
  for (let i = open; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        close = i;
        break;
      }
    } else if (ch === "," && depth === 1) {
      commas.push(i);
    }
  }
  if (close < 0) {
    return [pattern];
  }

  const head = pattern.slice(0, open);
  const tails = expandBraces(pattern.slice(close + 1));
  const bounds = [open, ...commas, close];
  const results: string[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    for (const option of expandBraces(pattern.slice(bounds[i] + 1, bounds[i + 1]))) {
      for (const tail of tails) {
        results.push(head + option + tail);
      }
    }
  }
  return results;
}
