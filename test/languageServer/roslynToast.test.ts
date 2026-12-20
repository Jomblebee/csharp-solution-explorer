import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { toastSeverity } from "../../src/languageServer/roslynToast.js";

describe("toastSeverity", () => {
  it("maps the LSP message types error, warning and info", () => {
    assert.equal(toastSeverity(1), "error");
    assert.equal(toastSeverity(2), "warning");
    assert.equal(toastSeverity(3), "info");
  });

  it("shows no message for a log-level or unknown toast", () => {
    assert.equal(toastSeverity(4), undefined);
    assert.equal(toastSeverity(undefined), undefined);
    assert.equal(toastSeverity(9), undefined);
  });
});
