import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isRunnable, refreshPortNeedsNoCertificate, refreshReachable, watchArguments, watchEnvironment, watchProblem } from "../../src/hotReload/watchCommand.js";

describe("watchArguments", () => {
  it("passes configuration, framework and launch profile as separate arguments", () => {
    assert.deepEqual(watchArguments("/src/My App/App.csproj", { configuration: "Release", framework: "net10.0", profile: "IIS & more" }), [
      ...["watch", "--non-interactive", "--project", "/src/My App/App.csproj"],
      ...["run", "-c", "Release", "--framework", "net10.0", "--launch-profile", "IIS & more"],
    ]);
  });

  it("leaves the profile to the SDK when none is chosen, and turns it off when asked", () => {
    assert.deepEqual(watchArguments("App.csproj", { configuration: "Debug" }).slice(4), ["run", "-c", "Debug"]);
    assert.deepEqual(watchArguments("App.csproj", { configuration: "Debug", noProfile: true }).slice(4), ["run", "-c", "Debug", "--no-launch-profile"]);
  });
});

describe("watchEnvironment", () => {
  it("gives dotnet watch another program than a browser, and a port for the page's refresh only when it is forwarded", () => {
    assert.deepEqual(watchEnvironment("true"), { DOTNET_WATCH_BROWSER_PATH: "true" });
    assert.deepEqual(watchEnvironment("true", 4711), { DOTNET_WATCH_BROWSER_PATH: "true", DOTNET_WATCH_AUTO_RELOAD_WS_PORT: "4711" });
  });
});

describe("refreshPortNeedsNoCertificate", () => {
  it("names the SDKs that open http and https on the same port", () => {
    const affected = ["10.0.100", "10.0.112-servicing.26422.108+95017c711e6a\n", "10.0.204"];
    const others = ["9.0.321", "10.0.300-servicing.26230.102+caa81fa4971f\n", "10.0.405", "11.0.100-rc.2.26504.105", ""];
    assert.deepEqual(affected.map(refreshPortNeedsNoCertificate), [true, true, true]);
    assert.deepEqual(others.map(refreshPortNeedsNoCertificate), [false, false, false, false, false]);
  });
});

describe("watchProblem", () => {
  it("accepts a current SDK, and one whose version it cannot read", () => {
    assert.equal(watchProblem({ ok: true, output: "10.0.300-servicing.26230.102+caa81fa4971f\n" }), undefined);
    assert.equal(watchProblem({ ok: true, output: "" }), undefined);
  });

  it("names an SDK that is too old", () => {
    assert.match(watchProblem({ ok: true, output: "6.0.428-servicing+abc" }) ?? "", /\.NET 7 SDK or later; this project uses 6\.0\.428\./);
  });

  it("says which SDK global.json misses", () => {
    const output = "The command could not be loaded, possibly because:\n  * ...\n\nInstall the [99.0.100] .NET SDK or update [/x/global.json] to match an installed SDK.\n\nLearn about";
    assert.match(watchProblem({ ok: false, output }) ?? "", /does not work here: Install the \[99\.0\.100\]/);
  });

  it("gives the first line of any other failure", () => {
    assert.match(watchProblem({ ok: false, output: "Could not execute because the file was not found.\nPossible reasons" }) ?? "", /here: Could not execute because the file was not found\.$/);
  });
});

describe("isRunnable", () => {
  it("tells programs from class libraries", () => {
    assert.deepEqual(["Exe", "WinExe", "Library", ""].map(isRunnable), [true, true, false, false]);
  });
});

describe("refreshReachable", () => {
  it("needs the same port number on the user's computer", () => {
    assert.equal(refreshReachable({ scheme: "http", authority: "localhost:4711" }, 4711), true);
    assert.equal(refreshReachable({ scheme: "http", authority: "127.0.0.1:4711" }, 4711), true);
    assert.equal(refreshReachable({ scheme: "http", authority: "localhost:4712" }, 4711), false);
    assert.equal(refreshReachable({ scheme: "https", authority: "name-4711.app.github.dev" }, 4711), false);
  });
});
