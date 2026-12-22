import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildServerEnv, buildServerLaunch, localServerKind } from "../../src/languageServer/roslynServer.js";

describe("buildServerLaunch", () => {
  it("launches a native apphost directly over stdio", () => {
    assert.deepEqual(buildServerLaunch({ entryPath: "/srv/lsp", kind: "exe" }, "Information", "/logs"), {
      command: "/srv/lsp",
      args: ["--logLevel=Information", "--extensionLogDirectory", "/logs", "--stdio"],
      launch: "native",
    });
  });

  it("launches a DLL via `dotnet exec`", () => {
    assert.deepEqual(buildServerLaunch({ entryPath: "/srv/lsp.dll", kind: "dll" }, "Warning", "/logs"), {
      command: "dotnet",
      args: ["exec", "/srv/lsp.dll", "--logLevel=Warning", "--extensionLogDirectory", "/logs", "--stdio"],
      launch: "dotnet",
    });
  });

  // Only `--csharpDesignTimePath` is passed; the Razor extension must NOT be passed via `--extension`
  // (the built-in-Razor server auto-loads it — passing it explicitly breaks the source-generator wiring).
  const razor = { csharpDesignTimePath: "/rz/Targets/CS.targets" };

  it("adds only --csharpDesignTimePath (no --extension) before --stdio", () => {
    assert.deepEqual(buildServerLaunch({ entryPath: "/srv/lsp", kind: "exe" }, "Information", "/logs", razor), {
      command: "/srv/lsp",
      args: [
        "--logLevel=Information",
        "--extensionLogDirectory",
        "/logs",
        "--csharpDesignTimePath",
        "/rz/Targets/CS.targets",
        "--stdio",
      ],
      launch: "native",
    });
  });

  it("does not pass --extension for the Razor cohost extension", () => {
    const { args } = buildServerLaunch({ entryPath: "/srv/lsp", kind: "exe" }, "Information", "/logs", razor);
    assert.ok(!args.includes("--extension"), "the Razor extension must not be passed via --extension");
  });

  it("threads the Razor arg through the `dotnet exec` launch too", () => {
    const { args } = buildServerLaunch({ entryPath: "/srv/lsp.dll", kind: "dll" }, "Warning", "/logs", razor);
    assert.deepEqual(args, [
      "exec",
      "/srv/lsp.dll",
      "--logLevel=Warning",
      "--extensionLogDirectory",
      "/logs",
      "--csharpDesignTimePath",
      "/rz/Targets/CS.targets",
      "--stdio",
    ]);
  });
});

describe("localServerKind", () => {
  it("treats a .dll path as a dotnet-exec launch", () => {
    assert.equal(localServerKind("/opt/Microsoft.CodeAnalysis.LanguageServer.dll"), "dll");
    assert.equal(localServerKind("/opt/Server.DLL"), "dll");
  });

  it("treats anything else as a native executable", () => {
    assert.equal(localServerKind("/opt/Microsoft.CodeAnalysis.LanguageServer"), "exe");
    assert.equal(localServerKind("C:/srv/Microsoft.CodeAnalysis.LanguageServer.exe"), "exe");
  });
});

describe("buildServerEnv", () => {
  it("adds Configuration and keeps the rest", () => {
    assert.deepEqual(buildServerEnv({ PATH: "/bin" }, "Release"), { PATH: "/bin", Configuration: "Release" });
  });

  it("replaces an inherited value however it is spelled", () => {
    assert.deepEqual(buildServerEnv({ CONFIGURATION: "Debug", configuration: "x" }, "Release"), { Configuration: "Release" });
  });
});
