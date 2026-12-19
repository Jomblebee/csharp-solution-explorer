import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { codeText, isReportedLive } from "../../../src/solutionExplorer/buildProblems/duplicateDiagnostics.js";

const build = { line: 11, code: "CS1002", message: "; expected" };

describe("isReportedLive", () => {
  it("matches the same code on the same line, whatever the wording", () => {
    assert.equal(isReportedLive(build, [{ line: 11, code: "CS1002", message: "; erwartet" }]), true);
  });

  it("ignores the code's case", () => {
    assert.equal(isReportedLive(build, [{ line: 11, code: "cs1002", message: "" }]), true);
  });

  it("does not match another line or another code", () => {
    assert.equal(isReportedLive(build, [{ line: 12, code: "CS1002", message: "; expected" }]), false);
    assert.equal(isReportedLive(build, [{ line: 11, code: "CS0103", message: "; expected" }]), false);
  });

  it("is false when the language server reports nothing", () => {
    assert.equal(isReportedLive(build, []), false);
  });

  it("compares messages for problems without a code", () => {
    const noCode = { line: 0, code: "", message: "Something broke" };
    assert.equal(isReportedLive(noCode, [{ line: 0, code: "", message: "Something broke " }]), true);
    assert.equal(isReportedLive(noCode, [{ line: 0, code: "X1", message: "Something broke" }]), false);
  });
});

describe("codeText", () => {
  it("reads every shape of a diagnostic code", () => {
    assert.equal(codeText("CS1002"), "CS1002");
    assert.equal(codeText(42), "42");
    assert.equal(codeText({ value: "IDE0051" }), "IDE0051");
    assert.equal(codeText(undefined), "");
  });
});
