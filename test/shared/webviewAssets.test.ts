// Drift guard: panels list their scripts and stylesheets as plain strings below `media/`. A wrong
// path is not a build error — the webview just gets a 404 and the panel fails at runtime (that is
// how the Options panel shipped broken in 0.16.0). This reads every panel source and checks that
// each referenced asset actually exists.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

// `npm test` runs from the repo root.
const repoRoot = process.cwd();
const srcDir = path.join(repoRoot, "src");
const mediaDir = path.join(repoRoot, "media");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

/** Every `styles: [...]` / `scripts: [...]` array literal of string paths in a source file. */
function referencedAssets(source: string): string[] {
  const assets: string[] = [];
  for (const list of source.matchAll(/\b(?:styles|scripts):\s*\[([^\]]*)\]/g)) {
    for (const literal of list[1].matchAll(/["']([^"']+)["']/g)) {
      assets.push(literal[1]);
    }
  }
  return assets;
}

const panels = sourceFiles(srcDir)
  .map((file) => ({ file: path.relative(repoRoot, file), assets: referencedAssets(readFileSync(file, "utf8")) }))
  .filter((panel) => panel.assets.length > 0);

describe("webview panel assets", () => {
  it("finds the panels (guards the scan itself)", () => {
    const files = panels.map((panel) => panel.file.split(path.sep).join("/"));
    assert.ok(files.includes("src/options/optionsPanel.ts"), `scanned: ${files.join(", ")}`);
  });

  for (const panel of panels) {
    it(`${panel.file} references only files that exist under media/`, () => {
      const missing = panel.assets.filter((asset) => !existsSync(path.join(mediaDir, ...asset.split("/"))));
      assert.deepEqual(missing, []);
    });
  }
});
