import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  addChangedEntry,
  checkedVersion,
  latestLtsMajor,
  PINS,
  readVersion,
  replacePin,
  roslynFromVsCodeCSharp,
  writeVersion,
} from "../../scripts/deps/pins.js";

const root = join(__dirname, "..", "..");
const pin = (name: string) => PINS.find((p) => p.name === name)!;

describe("readPin / replacePin", () => {
  it("finds every pin in its real source file", () => {
    for (const p of PINS) {
      const version = readVersion(p, readFileSync(join(root, p.file), "utf8"));
      assert.equal(checkedVersion(p, version), version, `${p.name} pin does not match its own format`);
    }
  });

  it("replaces only the constant", () => {
    const source = '// Verified against 1.0.0-1\nexport const X_VERSION = "1.0.0-1";\nconst y = "1.0.0-1";\n';
    assert.equal(
      replacePin(source, "X_VERSION", "2.0.0-5"),
      '// Verified against 1.0.0-1\nexport const X_VERSION = "2.0.0-5";\nconst y = "1.0.0-1";\n',
    );
  });

  it("fails when the constant is missing", () => {
    assert.throws(() => replacePin("const a = 1;\n", "X_VERSION", "1"), /no 'export const X_VERSION/);
  });
});

describe("readVersion / writeVersion for a file that is only the version", () => {
  it("reads and writes .nvmrc", () => {
    assert.equal(readVersion(pin("node"), "22\n"), "22");
    assert.equal(writeVersion(pin("node"), "22\n", "26"), "26\n");
  });
});

describe("latestLtsMajor", () => {
  it("takes the newest major that has an LTS release, not a newer Current or prerelease", () => {
    const index = JSON.stringify([
      { version: "v27.0.0-alpha.0.4.0", lts: false },
      { version: "v26.3.0", lts: "Ayla" },
      { version: "v25.9.0", lts: false },
      { version: "v24.11.0", lts: "Krypton" },
    ]);
    assert.equal(latestLtsMajor(index), "26");
  });

  it("fails without any LTS release", () => {
    assert.throws(() => latestLtsMajor('[{"version":"v27.0.0","lts":false}]'), /no LTS/);
  });
});

describe("roslynFromVsCodeCSharp", () => {
  it("reads defaults.roslyn", () => {
    assert.equal(roslynFromVsCodeCSharp('{"defaults":{"roslyn":"5.16.0-1.1.2","razor":"x"}}'), "5.16.0-1.1.2");
  });

  it("fails without it", () => {
    assert.throws(() => roslynFromVsCodeCSharp('{"defaults":{}}'), /no defaults.roslyn/);
  });
});

describe("checkedVersion", () => {
  it("accepts the upstream forms", () => {
    assert.equal(checkedVersion(pin("roslyn"), "5.16.0-2.26701.3"), "5.16.0-2.26701.3");
    assert.equal(checkedVersion(pin("netcoredbg"), "3.2.1-1100"), "3.2.1-1100");
    assert.equal(checkedVersion(pin("node"), "26"), "26");
    assert.equal(checkedVersion(pin("codeql"), "2.27.7"), "2.27.7");
  });

  it("refuses anything that could reach a branch name or a file", () => {
    for (const bad of ["latest", "5.16.0; rm -rf /", "3.2.1-1100\n", "../x", "5.16.0-2.26701.3 x"]) {
      assert.throws(() => checkedVersion(pin("roslyn"), bad), /refusing/);
    }
    assert.throws(() => checkedVersion(pin("netcoredbg"), "v3.2.1"), /refusing/);
    assert.throws(() => checkedVersion(pin("node"), "26.1.0"), /refusing/);
  });
});

describe("addChangedEntry", () => {
  const changelog = (unreleased: string): string =>
    `# Changelog\n\n## [Unreleased]\n${unreleased}\n## [0.18.0] - 2026-12-20\n\n### Changed\n\n- Old.\n`;

  it("opens a Changed subsection in an empty Unreleased section", () => {
    assert.equal(
      addChangedEntry(changelog("\n"), "- New."),
      "# Changelog\n\n## [Unreleased]\n\n### Changed\n\n- New.\n\n## [0.18.0] - 2026-12-20\n\n### Changed\n\n- Old.\n",
    );
  });

  it("appends to an existing Changed subsection, before the next one", () => {
    assert.equal(
      addChangedEntry(changelog("\n### Changed\n\n- A.\n\n### Fixed\n\n- F.\n"), "- New."),
      "# Changelog\n\n## [Unreleased]\n\n### Changed\n\n- A.\n\n- New.\n\n### Fixed\n\n- F.\n\n## [0.18.0] - 2026-12-20\n\n### Changed\n\n- Old.\n",
    );
  });

  it("adds Changed after the other subsections", () => {
    assert.equal(
      addChangedEntry(changelog("\n### Fixed\n\n- F.\n"), "- New."),
      "# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- F.\n\n### Changed\n\n- New.\n\n## [0.18.0] - 2026-12-20\n\n### Changed\n\n- Old.\n",
    );
  });
});
