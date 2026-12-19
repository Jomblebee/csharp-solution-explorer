import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bumpFor, nextVersion, releaseChangelog, releaseNotes, unreleasedKinds } from "../../scripts/release/changelog.js";

const changelog = (unreleased: string): string =>
  `# Changelog\n\nIntro.\n\n## [Unreleased]\n${unreleased}\n## [0.16.0] - 2026-08-08\n\n### Fixed\n\n- Old fix.\n`;

describe("unreleasedKinds", () => {
  it("lists only the subsections that have entries", () => {
    const text = changelog("\n### Added\n\n- New thing.\n\n### Changed\n\n### Fixed\n\n- A fix\n  over two lines.\n");
    assert.deepEqual(unreleasedKinds(text), ["Added", "Fixed"]);
  });

  it("ignores the released sections below", () => {
    assert.deepEqual(unreleasedKinds(changelog("\n")), []);
  });

  it("fails without an Unreleased section", () => {
    assert.throws(() => unreleasedKinds("# Changelog\n\n## [0.1.0] - 2026-01-01\n"), /no '## \[Unreleased\]'/);
  });
});

describe("bumpFor", () => {
  it("is a patch for fixes and security fixes only", () => {
    assert.equal(bumpFor(changelog("\n### Fixed\n\n- A fix.\n\n### Security\n\n- A patch.\n")), "patch");
  });

  it("is a minor release as soon as something was added or changed", () => {
    assert.equal(bumpFor(changelog("\n### Added\n\n- New.\n\n### Fixed\n\n- Fix.\n")), "minor");
    assert.equal(bumpFor(changelog("\n### Changed\n\n- Different.\n")), "minor");
    assert.equal(bumpFor(changelog("\n### Removed\n\n- Gone.\n")), "minor");
  });

  it("is a major release when an entry is marked Breaking", () => {
    assert.equal(bumpFor(changelog("\n### Changed\n\n- **Breaking:** settings renamed.\n")), "major");
  });

  it("does not look at Breaking markers of older releases", () => {
    const text = changelog("\n### Fixed\n\n- Fix.\n").replace("- Old fix.", "- **Breaking:** long ago.");
    assert.equal(bumpFor(text), "patch");
  });

  it("refuses an empty release", () => {
    assert.throws(() => bumpFor(changelog("\n### Added\n\n")), /nothing to release/);
  });
});

describe("nextVersion", () => {
  it("bumps each part and resets the lower ones", () => {
    assert.equal(nextVersion("0.16.3", "patch"), "0.16.4");
    assert.equal(nextVersion("0.16.3", "minor"), "0.17.0");
    assert.equal(nextVersion("0.16.3", "major"), "1.0.0");
  });

  it("rejects a pre-release version", () => {
    assert.throws(() => nextVersion("1.0.0-beta.1", "patch"), /not a plain/);
  });
});

describe("releaseChangelog", () => {
  it("turns Unreleased into the dated version and opens a new empty Unreleased", () => {
    const text = releaseChangelog(changelog("\n### Added\n\n- New.\n"), "0.17.0", "2026-12-19");
    assert.match(text, /## \[Unreleased\]\n\n## \[0\.17\.0\] - 2026-12-19\n\n### Added\n\n- New\.\n/);
    assert.deepEqual(unreleasedKinds(text), []);
    assert.equal(releaseNotes(text, "0.17.0"), "### Added\n\n- New.");
  });

  it("refuses a version that is already in the changelog", () => {
    assert.throws(() => releaseChangelog(changelog("\n### Fixed\n\n- Fix.\n"), "0.16.0", "2026-12-19"), /already has/);
  });
});

describe("releaseNotes", () => {
  it("returns the entries of one release without its heading", () => {
    assert.equal(releaseNotes(changelog("\n"), "0.16.0"), "### Fixed\n\n- Old fix.");
  });

  it("is undefined for a version that is not in the changelog", () => {
    assert.equal(releaseNotes(changelog("\n"), "9.9.9"), undefined);
  });
});
