import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import {
  buildDiscoveryExcludeGlob,
  DEFAULT_DISCOVERY_EXCLUDES,
  expandBraces,
} from "../../src/solutionExplorer/discoveryExclude.js";

/** The patterns inside the outer `{…}` group. */
const patternsOf = (glob: string): string[] => {
  assert.ok(glob.startsWith("{") && glob.endsWith("}"), `not a single brace group: ${glob}`);
  return glob.slice(1, -1).split(",");
};

/** Whether `relativePath` (posix, workspace-folder relative) is excluded by the built glob. */
const excludes = (glob: string, relativePath: string): boolean => path.posix.matchesGlob(relativePath, glob);

describe("buildDiscoveryExcludeGlob", () => {
  it("contains only the defaults when nothing is configured", () => {
    assert.deepEqual(patternsOf(buildDiscoveryExcludeGlob([], {})), [...DEFAULT_DISCOVERY_EXCLUDES]);
  });

  it("tolerates missing or malformed settings", () => {
    const defaults = [...DEFAULT_DISCOVERY_EXCLUDES];
    assert.deepEqual(patternsOf(buildDiscoveryExcludeGlob(undefined, undefined)), defaults);
    assert.deepEqual(patternsOf(buildDiscoveryExcludeGlob("artifacts/**", ["x"])), defaults);
    assert.deepEqual(patternsOf(buildDiscoveryExcludeGlob([42, null, "  "], { "": true })), defaults);
  });

  it("keeps excluding build output and tooling folders", () => {
    const glob = buildDiscoveryExcludeGlob([], {});
    assert.equal(excludes(glob, "src/App/bin/Debug/App.sln"), true);
    assert.equal(excludes(glob, "node_modules/pkg/x.sln"), true);
    assert.equal(excludes(glob, "App.sln"), false);
    assert.equal(excludes(glob, "src/App.slnx"), false);
  });

  it("adds the user's exclude patterns", () => {
    const glob = buildDiscoveryExcludeGlob(["artifacts/**", "**/.claude/worktrees/**"], {});
    assert.equal(excludes(glob, "artifacts/Customer/Old.sln"), true);
    assert.equal(excludes(glob, ".claude/worktrees/feature/App.sln"), true);
    assert.equal(excludes(glob, "src/App.sln"), false);
  });

  it("anchors a pattern without **/ to the workspace folder", () => {
    const glob = buildDiscoveryExcludeGlob(["artifacts/**"], {});
    assert.equal(excludes(glob, "src/artifacts/App.sln"), false);
  });

  it("treats a bare folder name or path as the whole folder", () => {
    const glob = buildDiscoveryExcludeGlob(["artifacts", ".claude/worktrees/"], {});
    assert.equal(excludes(glob, "artifacts/deep/nested/App.sln"), true);
    assert.equal(excludes(glob, ".claude/worktrees/x/App.slnx"), true);
  });

  it("normalises backslashes and a leading ./", () => {
    const glob = buildDiscoveryExcludeGlob(["./old\\copies"], {});
    assert.equal(excludes(glob, "old/copies/App.sln"), true);
  });

  it("can hide a single solution file", () => {
    const glob = buildDiscoveryExcludeGlob(["**/Legacy.sln"], {});
    assert.equal(excludes(glob, "src/Legacy.sln"), true);
    assert.equal(excludes(glob, "src/App.sln"), false);
  });

  it("honours enabled files.exclude entries only", () => {
    const glob = buildDiscoveryExcludeGlob([], {
      "**/artifacts": true,
      "samples/**": false,
      "**/*.generated.sln": { when: "$(basename).sln" },
    });
    assert.equal(excludes(glob, "artifacts/App.sln"), true);
    assert.equal(excludes(glob, "nested/artifacts/App.sln"), true);
    assert.equal(excludes(glob, "samples/App.sln"), false);
    assert.equal(excludes(glob, "src/App.generated.sln"), false);
  });

  it("flattens brace groups so the result is a single, non-nested group", () => {
    const glob = buildDiscoveryExcludeGlob(["**/{artifacts,old}/**"], { "**/*.{bak,orig}": true });
    const patterns = patternsOf(glob);
    for (const pattern of patterns) {
      assert.ok(!/[{}]/.test(pattern), `nested brace left in ${pattern}`);
    }
    assert.equal(excludes(glob, "old/App.sln"), true);
    assert.equal(excludes(glob, "x/artifacts/App.sln"), true);
    assert.ok(patterns.includes("**/*.bak"));
  });

  it("lists every pattern once", () => {
    const patterns = patternsOf(buildDiscoveryExcludeGlob(["**/bin/**", "artifacts/**"], { "artifacts/**": true }));
    assert.equal(new Set(patterns).size, patterns.length);
  });
});

describe("expandBraces", () => {
  it("returns a pattern without braces unchanged", () => {
    assert.deepEqual(expandBraces("**/*.sln"), ["**/*.sln"]);
  });

  it("expands a single group", () => {
    assert.deepEqual(expandBraces("**/*.{sln,slnx}"), ["**/*.sln", "**/*.slnx"]);
  });

  it("expands several and nested groups", () => {
    assert.deepEqual(expandBraces("{a,b}/{c,d{e,f}}"), ["a/c", "a/de", "a/df", "b/c", "b/de", "b/df"]);
  });

  it("keeps an unbalanced brace literally", () => {
    assert.deepEqual(expandBraces("weird{name"), ["weird{name"]);
  });
});
