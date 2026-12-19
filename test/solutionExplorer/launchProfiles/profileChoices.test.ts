import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildProfileChoices,
  DEFAULT_PROFILE_VALUE,
  EDIT_PROFILES_VALUE,
  NO_PROFILE_VALUE,
} from "../../../src/solutionExplorer/launchProfiles/profileChoices.js";

const profiles = [
  { name: "https", runnable: true },
  { name: "IIS Express", runnable: false },
  { name: "http", runnable: true },
];

describe("buildProfileChoices", () => {
  it("lists runnable profiles, default, none, unsupported and edit in that order", () => {
    const { options } = buildProfileChoices(profiles, { kind: "default" });
    assert.deepEqual(
      options.map((o) => [o.value, o.label, o.disabled === true]),
      [
        ["https", "https", false],
        ["http", "http", false],
        [DEFAULT_PROFILE_VALUE, "Default (https)", false],
        [NO_PROFILE_VALUE, "No launch profile", false],
        ["unsupported:IIS Express", "IIS Express (not supported)", true],
        [EDIT_PROFILES_VALUE, "Edit profiles…", false],
      ],
    );
  });

  it("selects the default when nothing is pinned", () => {
    assert.equal(buildProfileChoices(profiles, { kind: "default" }).selected, DEFAULT_PROFILE_VALUE);
  });

  it("selects 'No launch profile' when opted out", () => {
    assert.equal(buildProfileChoices(profiles, { kind: "none" }).selected, NO_PROFILE_VALUE);
  });

  it("selects a pinned profile case-insensitively, using the file's spelling", () => {
    assert.equal(buildProfileChoices(profiles, { kind: "named", name: "HTTP" }).selected, "http");
  });

  it("falls back to the default when the pinned profile is gone or unsupported", () => {
    assert.equal(buildProfileChoices(profiles, { kind: "named", name: "staging" }).selected, DEFAULT_PROFILE_VALUE);
    assert.equal(
      buildProfileChoices(profiles, { kind: "named", name: "IIS Express" }).selected,
      DEFAULT_PROFILE_VALUE,
    );
  });

  it("labels the default plainly when the project has no runnable profile", () => {
    const { options } = buildProfileChoices([], { kind: "default" });
    assert.deepEqual(
      options.map((o) => o.label),
      ["Default", "No launch profile", "Edit profiles…"],
    );
  });
});
