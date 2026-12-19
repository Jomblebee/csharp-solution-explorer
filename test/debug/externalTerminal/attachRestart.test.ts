import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  discardAttachToken,
  ExternalAttachMarkers,
  newAttachToken,
  restartHostFor,
} from "../../../src/debug/externalTerminal/attachRestart.js";

/** A configuration as `startDebuggingInExternalTerminal` starts it, with a freshly issued token. */
const started = (overrides: Partial<ExternalAttachMarkers> = {}): ExternalAttachMarkers => ({
  ownsExternalProcess: true,
  attachToken: newAttachToken(),
  terminalHost: "integrated",
  ...overrides,
});

describe("restartHostFor", () => {
  it("passes the original start through, and asks the next arrival to respawn", () => {
    const config = started();
    // The same object comes back when VS Code restarts the session — that is the whole signal.
    assert.equal(restartHostFor(config), undefined);
    assert.equal(restartHostFor(config), "integrated");
  });

  it("respawns in the external window for a session hosted there", () => {
    const config = started({ terminalHost: "external" });
    restartHostFor(config);
    assert.equal(restartHostFor(config), "external");
  });

  it("falls back to the external window when the host is missing", () => {
    // Defaulting matches spawnForAttach's own default; refusing to restart would be worse than
    // restarting into the other kind of terminal.
    const config = started({ terminalHost: undefined });
    restartHostFor(config);
    assert.equal(restartHostFor(config), "external");
  });

  it("never touches a configuration that is not ours", () => {
    // A hand-authored `attach` reaches the same guard in the provider and must pass through forever.
    const foreign: ExternalAttachMarkers = { attachToken: "attach-1" };
    assert.equal(restartHostFor(foreign), undefined);
    assert.equal(restartHostFor(foreign), undefined);
    assert.equal(restartHostFor({ ownsExternalProcess: false }), undefined);
  });

  it("treats a token-less config of ours as a restart rather than re-attaching to a stale pid", () => {
    assert.equal(restartHostFor({ ownsExternalProcess: true, terminalHost: "integrated" }), "integrated");
  });

  it("keeps concurrent sessions independent", () => {
    const first = started({ terminalHost: "integrated" });
    const second = started({ terminalHost: "external" });
    assert.equal(restartHostFor(second), undefined);
    assert.equal(restartHostFor(first), undefined);
    assert.equal(restartHostFor(first), "integrated");
    assert.equal(restartHostFor(second), "external");
  });

  it("does not let a discarded token's config pass through", () => {
    // The token is discarded when the session never started, so nothing is left to spend later.
    const config = started();
    discardAttachToken(config.attachToken as string);
    assert.equal(restartHostFor(config), "integrated");
  });

  it("issues distinct tokens", () => {
    assert.notEqual(newAttachToken(), newAttachToken());
  });
});
