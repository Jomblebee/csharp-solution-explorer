// While the server is not running we still register a (no-op) formatter, because the manifest names
// this extension as the default formatter unconditionally. Without it VS Code answers every format
// request with "Extension … cannot format 'csharp'-files", which names no cause and offers no fix.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  fallbackMessage,
  shouldRegisterFallbackFormatter,
} from "../../src/languageServer/formattingFallback.js";

describe("shouldRegisterFallbackFormatter", () => {
  it("stands down once the real client owns the providers", () => {
    assert.equal(shouldRegisterFallbackFormatter("running"), false);
  });

  for (const phase of ["disabled", "msExtConflict", "downloading", "starting", "restarting", "stopped", "failed"] as const) {
    it(`covers the '${phase}' phase`, () => {
      assert.equal(shouldRegisterFallbackFormatter(phase), true);
    });
  }
});

describe("fallbackMessage", () => {
  it("explains the Microsoft C# extension conflict", () => {
    const message = fallbackMessage("msExtConflict");
    assert.ok(message);
    assert.match(message, /ms-dotnettools\.csharp/);
  });

  it("explains the server being switched off", () => {
    const message = fallbackMessage("disabled");
    assert.ok(message);
    assert.match(message, /csharpSolutionExplorer\.languageServer\.enabled/);
  });

  it("explains a failed start", () => {
    assert.ok(fallbackMessage("failed"));
  });

  // A no-op save beats an error toast during the one-time ~60 MB download.
  for (const phase of ["downloading", "starting", "restarting"] as const) {
    it(`stays quiet while the server is coming up ('${phase}')`, () => {
      assert.equal(fallbackMessage(phase), undefined);
    });
  }

  it("stays quiet when the server is running", () => {
    assert.equal(fallbackMessage("running"), undefined);
  });
});
