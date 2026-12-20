import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { minimumVsCode } from "../../scripts/minimumVsCode.js";

const root = join(__dirname, "..", "..");
const read = (file: string): string => readFileSync(join(root, file), "utf8");

describe("minimumVsCode", () => {
  it("reads the version from a caret range", () => {
    assert.equal(minimumVsCode('{"engines":{"vscode":"^1.98.0"}}'), "1.98.0");
  });

  it("refuses anything else", () => {
    for (const range of ['">=1.98.0"', '"1.98.0"', '"^1.98"', "null"]) {
      assert.throws(() => minimumVsCode(`{"engines":{"vscode":${range}}}`), /engines.vscode must look like/);
    }
  });
});

// engines.vscode in package.json is the one place that says which VS Code is the oldest supported.
// These tests name every other place that must agree, so raising it cannot miss one.
describe("the minimum VS Code agrees everywhere", () => {
  const packageJson = read("package.json");
  const minimum = minimumVsCode(packageJson);
  const shortForm = minimum.replace(/\.0$/, "");

  it("@types/vscode describes exactly the minimum, so no newer API compiles", () => {
    const types = (JSON.parse(packageJson) as { devDependencies: Record<string, string> }).devDependencies["@types/vscode"];
    assert.equal(types, minimum, `set "@types/vscode": "${minimum}" (npm install --save-exact --save-dev @types/vscode@${minimum})`);
  });

  it("the README badge and requirements name it", () => {
    const readme = read("README.md");
    const named = [...readme.matchAll(/VS(?: |%20)Code(?: |-)(?:≥|%E2%89%A5) ?(\d+\.\d+(?:\.\d+)?)/g)].map((m) => m[1]);
    assert.ok(named.length >= 3, `expected the badge (label, URL) and the requirements line, found ${named.length}`);
    assert.deepEqual(
      named.filter((v) => v !== shortForm),
      [],
      `README.md must say VS Code ≥ ${shortForm} everywhere`,
    );
  });
});
