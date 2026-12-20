import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { PINS, readPin } from "../../scripts/deps/pins.js";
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

/** Every file under `dir` (relative to the repository root), recursively. */
function filesUnder(dir: string): string[] {
  const full = join(root, dir);
  if (statSync(full).isFile()) {
    return [dir];
  }
  return readdirSync(full).flatMap((name) => filesUnder(relative(root, join(full, name))));
}

// Each pinned version is written in one place. Where a copy would go stale on the next bump
// (code, settings, workflows, the README and the other docs), these tests fail. CHANGELOG.md and test
// data may name old and current versions as history or as examples; docs may name an old one as
// history, never the current one.
describe("each pinned version has one home", () => {
  const checked = [
    "src",
    "package.json",
    "README.md",
    ".github",
    "docs",
    "AGENTS.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "THIRD_PARTY_NOTICES.md",
  ].flatMap(filesUnder);

  for (const pin of PINS.filter((p) => p.constant)) {
    it(`${pin.name}: only ${pin.constant} in ${pin.file} names the version`, () => {
      const version = readPin(read(pin.file), pin.constant!);
      const copies = checked.filter((file) => file !== pin.file && read(file).includes(version));
      assert.deepEqual(copies, [], `use ${pin.constant} instead of writing ${version} again`);
    });
  }

  it("Node.js for CI and development: every workflow reads .nvmrc", () => {
    assert.match(read(".nvmrc"), /^\d+\n$/, ".nvmrc holds one major version");
    const literal = filesUnder(".github/workflows").filter((file) => /^\s*node-version:/m.test(read(file)));
    assert.deepEqual(literal, [], "use node-version-file: .nvmrc");
  });
});
