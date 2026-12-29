import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { notifyBuildFailed } from "../../src/debug/buildFailedNotification.js";

describe("notifyBuildFailed", () => {
  it("returns while the notification is still open", () => {
    const shown: string[][] = [];
    const result: unknown = notifyBuildFailed(
      (message, ...items) => {
        shown.push([message, ...items]);
        return new Promise<string | undefined>(() => {});
      },
      "Build failed.",
      { "Show Output": () => assert.fail("nothing was chosen") },
    );
    assert.equal(result, undefined);
    assert.deepEqual(shown, [["Build failed.", "Show Output"]]);
  });

  it("runs the action of the button chosen later", async () => {
    const ran: string[] = [];
    let answer: (choice: string) => void = () => {};
    notifyBuildFailed(
      () => new Promise<string>((resolve) => (answer = resolve)),
      "Build failed.",
      { "Show Error List": () => ran.push("list"), "Show Output": () => ran.push("output") },
    );
    assert.deepEqual(ran, []);
    answer("Show Output");
    await new Promise(setImmediate);
    assert.deepEqual(ran, ["output"]);
  });
});
