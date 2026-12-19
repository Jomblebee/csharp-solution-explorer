// Drift guard for the contributed formatter. `configurationDefaults` names this extension by id, so
// a publisher/name change or a typo silently breaks formatting for every user with no error anywhere
// — nothing at build time checks that string against the manifest it lives in.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import {
  EXTENSION_ID,
  FORMATTER_LANGUAGES,
  validateConfigurationDefaults,
} from "../../src/languageServer/formatterContribution.js";

// `npm test` runs from the repo root, which is where the manifest under test lives.
const manifest = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
  publisher: string;
  name: string;
  contributes: {
    languages?: { id: string }[];
    configurationDefaults?: Record<string, Record<string, unknown>>;
  };
};

describe("the contributed formatter", () => {
  it("uses the id VS Code will actually look up", () => {
    assert.equal(EXTENSION_ID, `${manifest.publisher}.${manifest.name}`);
  });

  it("claims only languages the extension contributes", () => {
    const contributed = (manifest.contributes.languages ?? []).map((language) => language.id);
    const unknown = FORMATTER_LANGUAGES.filter((language) => !contributed.includes(language));
    assert.deepEqual(
      unknown,
      [],
      "claiming editor.defaultFormatter for a language we register no provider for makes VS Code " +
        "report 'cannot format' — `razor` in particular is not ours, `.cshtml` maps to aspnetcorerazor",
    );
  });

  it("passes its own manifest", () => {
    assert.deepEqual(validateConfigurationDefaults(manifest), []);
  });
});

describe("validateConfigurationDefaults", () => {
  const withDefaults = (configurationDefaults: Record<string, Record<string, unknown>>) => ({
    publisher: "jomblebee",
    name: "jomblebee-csharp-solution-explorer",
    contributes: { languages: [{ id: "csharp" }, { id: "aspnetcorerazor" }], configurationDefaults },
  });

  it("accepts a block naming this extension", () => {
    assert.deepEqual(validateConfigurationDefaults(withDefaults({ "[csharp]": { "editor.defaultFormatter": EXTENSION_ID } })), []);
  });

  it("rejects a block still naming the Microsoft extension", () => {
    const problems = validateConfigurationDefaults(
      withDefaults({ "[csharp]": { "editor.defaultFormatter": "ms-dotnettools.csharp" } }),
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0], /ms-dotnettools\.csharp/);
  });

  it("rejects a language the extension does not contribute", () => {
    const problems = validateConfigurationDefaults(
      withDefaults({ "[razor]": { "editor.defaultFormatter": EXTENSION_ID } }),
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0], /razor/);
  });

  it("ignores non-language keys, which configurationDefaults also allows", () => {
    assert.deepEqual(validateConfigurationDefaults(withDefaults({ "editor.tabSize": 4 } as never)), []);
  });

  it("ignores a language block that sets no formatter", () => {
    assert.deepEqual(validateConfigurationDefaults(withDefaults({ "[csharp]": { "editor.formatOnType": true } })), []);
  });
});
