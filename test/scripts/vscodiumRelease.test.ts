import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  assetName,
  checkedVersion,
  downloadUrl,
  executablePath,
  isVsCodium,
  parseChecksum,
  unpackCommand,
} from "../../scripts/vscodium/release.js";

describe("assetName", () => {
  it("names the archive for each system", () => {
    assert.equal(assetName("1.2.3", { platform: "linux", arch: "x64" }), "VSCodium-linux-x64-1.2.3.tar.gz");
    assert.equal(assetName("1.2.3", { platform: "win32", arch: "x64" }), "VSCodium-win32-x64-1.2.3.zip");
    assert.equal(assetName("1.2.3", { platform: "darwin", arch: "arm64" }), "VSCodium-darwin-arm64-1.2.3.zip");
  });

  it("refuses a system without a build", () => {
    assert.throws(() => assetName("1.2.3", { platform: "freebsd", arch: "x64" }), /No VSCodium build/);
    assert.throws(() => assetName("1.2.3", { platform: "linux", arch: "ia32" }), /No VSCodium build/);
  });

  it("is downloaded from the release tagged with the version", () => {
    assert.equal(
      downloadUrl("1.2.3", "a.zip"),
      "https://github.com/VSCodium/vscodium/releases/download/1.2.3/a.zip",
    );
  });
});

describe("checkedVersion", () => {
  it("accepts a release version only", () => {
    assert.equal(checkedVersion("1.2.34567"), "1.2.34567");
    for (const bad of [undefined, "", "latest", "v1.2.3", "1.2", "1.2.3/..", "1.2.3\n"]) {
      assert.throws(() => checkedVersion(bad), /Not a VSCodium version/);
    }
  });
});

describe("parseChecksum", () => {
  const hash = "a".repeat(64);

  it("reads the hash of the named file", () => {
    assert.equal(parseChecksum(`${hash}  x.zip\n`, "x.zip"), hash);
    assert.equal(parseChecksum(`${hash.toUpperCase()} *x.zip\r\n`, "x.zip"), hash);
  });

  it("fails for another file, a short hash or no checksum at all", () => {
    for (const text of [`${hash}  y.zip\n`, `${"a".repeat(40)}  x.zip\n`, "Not Found", ""]) {
      assert.throws(() => parseChecksum(text, "x.zip"), /No SHA-256 for x.zip/);
    }
  });
});

describe("executablePath", () => {
  it("is the application binary, not the bin/codium script", () => {
    assert.equal(executablePath("d", "linux"), join("d", "codium"));
    assert.equal(executablePath("d", "win32"), join("d", "VSCodium.exe"));
    assert.equal(executablePath("d", "darwin"), join("d", "VSCodium.app", "Contents", "MacOS", "VSCodium"));
  });

  it("is recognised as VSCodium, VS Code is not", () => {
    for (const platform of ["linux", "win32", "darwin"] as const) {
      assert.ok(isVsCodium(executablePath("d", platform)), platform);
    }
    assert.ok(isVsCodium("C:\\apps\\VSCodium\\VSCodium.exe"));
    for (const other of [undefined, "", "/usr/share/code/code", "C:\\vscode\\Code.exe", "/codium/Electron"]) {
      assert.ok(!isVsCodium(other), String(other));
    }
  });
});

describe("unpackCommand", () => {
  it("uses the tool each system has", () => {
    assert.deepEqual(unpackCommand("a", "d", "linux"), ["tar", ["-xzf", "a", "-C", "d"]]);
    assert.deepEqual(unpackCommand("a", "d", "darwin"), ["ditto", ["-x", "-k", "a", "d"]]);
    assert.deepEqual(unpackCommand("a", "d", "win32", "D:\\Win"), ["D:\\Win\\System32\\tar.exe", ["-xf", "a", "-C", "d"]]);
  });
});
