import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  capabilityLine,
  customBrowser,
  findBrowsers,
  guessFamily,
  NO_BROWSER,
  preferredBrowser,
  remoteBrowsers,
  splitArguments,
  type BrowserEnv,
} from "../../src/browser/catalog.js";

function fakeEnv(
  platform: NodeJS.Platform,
  files: Record<string, string>,
  directories: string[] = [],
  env: Record<string, string> = {},
): BrowserEnv {
  return {
    platform,
    env,
    homeDir: platform === "win32" ? "C:\\Users\\me" : "/home/me",
    isFile: (file) => Object.hasOwn(files, file),
    isDirectory: (directory) => directories.includes(directory),
    listDirectory: (directory) =>
      Object.keys(files)
        .filter((file) => file.startsWith(`${directory}/`))
        .map((file) => file.slice(directory.length + 1)),
    readText: (file) => files[file],
  };
}

const ids = (env: BrowserEnv): string[] => findBrowsers(env).map((browser) => browser.id);

describe("findBrowsers", () => {
  it("offers only the default browser when nothing is installed", () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const browsers = findBrowsers(fakeEnv(platform, {}));
      assert.deepEqual(browsers.map((browser) => browser.id), ["default"]);
      assert.equal(preferredBrowser(browsers).id, "default");
    }
  });

  it("looks into the Windows installation folders", () => {
    const chrome = "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe";
    const firefox = "C:\\Program Files\\Mozilla Firefox\\firefox.exe";
    const opera = "C:\\Users\\me\\AppData\\Local\\Programs\\Opera\\opera.exe";
    const env = fakeEnv("win32", { [chrome]: "", [firefox]: "", [opera]: "" }, [], {
      LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
      PROGRAMFILES: "C:\\Program Files",
      "PROGRAMFILES(X86)": "C:\\Program Files (x86)",
    });
    assert.deepEqual(ids(env), ["default", "chrome", "firefox", "opera"]);
    assert.equal(findBrowsers(env)[1].executable, chrome);
  });

  it("takes the program inside the bundle on macOS, also from the user's Applications", () => {
    const edge = "/home/me/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
    const ladybird = "/Applications/Ladybird.app/Contents/MacOS/Ladybird";
    const env = fakeEnv("darwin", { [edge]: "", [ladybird]: "" }, ["/Applications/Safari.app"]);
    const browsers = findBrowsers(env);
    assert.deepEqual(browsers.map((browser) => browser.id), ["default", "edge", "ladybird", "safari"]);
    assert.equal(browsers[1].executable, edge);
    assert.deepEqual(browsers[3], {
      id: "safari",
      name: "Safari",
      family: "other",
      executable: "/usr/bin/open",
      args: ["-a", "Safari", "{url}"],
    });
  });

  it("finds Linux browsers on PATH and at fixed places", () => {
    const env = fakeEnv("linux", { "/custom/bin/brave-browser": "", "/snap/bin/chromium": "" }, [], {
      PATH: "/usr/bin:/custom/bin",
    });
    assert.deepEqual(ids(env), ["default", "brave", "chromium"]);
  });

  it("takes the snap rather than Ubuntu's script that starts it", () => {
    const env = fakeEnv("linux", { "/usr/bin/firefox": "", "/snap/bin/firefox": "" }, [], { PATH: "/usr/bin:/snap/bin" });
    assert.equal(findBrowsers(env).find((browser) => browser.id === "firefox")?.executable, "/snap/bin/firefox");
  });
});

describe("preferredBrowser", () => {
  it("prefers Chrome, then Edge, then another Chromium browser, never Firefox", () => {
    const [fallback, chrome, edge] = remoteBrowsers();
    const firefox = { id: "firefox", name: "Firefox", family: "firefox" as const };
    const brave = { id: "brave", name: "Brave", family: "chromium" as const };
    assert.equal(preferredBrowser([fallback, edge, chrome]).id, "chrome");
    assert.equal(preferredBrowser([fallback, firefox, brave, edge]).id, "edge");
    assert.equal(preferredBrowser([fallback, firefox, brave]).id, "brave");
    assert.equal(preferredBrowser([fallback, firefox]).id, "default");
  });
});

describe("custom entries", () => {
  it("guesses the family from the program's name", () => {
    assert.equal(guessFamily("C:\\x\\msedge.exe"), "chromium");
    assert.equal(guessFamily("/Applications/Google Chrome Canary.app"), "chromium");
    assert.equal(guessFamily("/usr/bin/firefox-developer-edition"), "firefox");
    assert.equal(guessFamily("/opt/zen/zen"), "firefox");
    assert.equal(guessFamily("/usr/bin/Ladybird"), "ladybird");
    assert.equal(guessFamily("/usr/bin/citizen"), "other");
  });

  it("keeps the given family and arguments, and drops an entry whose program is gone", () => {
    const env = fakeEnv("linux", { "/home/me/b/run": "" });
    const entry = { name: "Mine", path: "~/b/run", args: ["--x", "{url}"], family: "chromium" };
    assert.deepEqual(customBrowser(entry, env), {
      id: "custom:Mine",
      name: "Mine",
      family: "chromium",
      executable: "/home/me/b/run",
      args: ["--x", "{url}"],
    });
    assert.equal(customBrowser({ name: "Gone", path: "/nowhere" }, env), undefined);
    assert.deepEqual(findBrowsers(env, [{ name: "Gone", path: "/nowhere" }]).length, 1);
  });

  it("finds a bare program name on PATH", () => {
    const env = fakeEnv("win32", { "C:\\tools\\floorp.exe": "" }, [], { PATH: "C:\\tools" });
    assert.equal(customBrowser({ name: "F", path: "floorp.exe" }, env)?.executable, "C:\\tools\\floorp.exe");
  });

  it("resolves a macOS bundle through Info.plist, its name or its only program", () => {
    const plist = "<plist><dict><key>CFBundleExecutable</key>\n <string>real</string></dict></plist>";
    const env = fakeEnv("darwin", {
      "/A/Nice.app/Contents/Info.plist": plist,
      "/A/Nice.app/Contents/MacOS/real": "",
      "/A/Nice.app/Contents/MacOS/helper": "",
      "/A/Plain.app/Contents/MacOS/Plain": "",
      "/A/Plain.app/Contents/MacOS/helper": "",
      "/A/One.app/Contents/MacOS/other": "",
    });
    const resolve = (path: string): string | undefined => customBrowser({ name: "x", path }, env)?.executable;
    assert.equal(resolve("/A/Nice.app/"), "/A/Nice.app/Contents/MacOS/real");
    assert.equal(resolve("/A/Plain.app"), "/A/Plain.app/Contents/MacOS/Plain");
    assert.equal(resolve("/A/One.app"), "/A/One.app/Contents/MacOS/other");
    assert.equal(resolve("/A/Missing.app"), undefined);
  });

  it("offers Chrome, Edge and unchecked custom paths in a remote window", () => {
    const browsers = remoteBrowsers([{ name: "Local", path: "C:\\b\\brave.exe" }]);
    assert.deepEqual(browsers.map((browser) => browser.id), ["default", "chrome", "edge", "custom:Local"]);
    assert.equal(browsers[1].executable, undefined);
    assert.equal(browsers[3].family, "chromium");
  });

  it("splits typed arguments and respects quotes", () => {
    assert.deepEqual(splitArguments(` --a  --dir="C:\\My Data" '{url}' `), ["--a", "--dir=C:\\My Data", "{url}"]);
    assert.deepEqual(splitArguments(""), []);
  });
});

describe("capabilityLine", () => {
  const context = { remote: false, ownWindow: true, closeEndsDebugging: true };

  it("promises WebAssembly breakpoints for every browser with a window of ours", () => {
    const chrome = { id: "chrome", name: "Chrome", family: "chromium" as const };
    const firefox = { id: "firefox", name: "Firefox", family: "firefox" as const };
    for (const browser of [chrome, firefox]) {
      assert.equal(capabilityLine(browser, context), "own window, closes with the program, C# breakpoints in WebAssembly");
    }
  });

  it("knows what a remote window and the everyday profile change", () => {
    const chrome = { id: "chrome", name: "Chrome", family: "chromium" as const };
    const firefox = { id: "firefox", name: "Firefox", family: "firefox" as const };
    assert.match(capabilityLine(firefox, { ...context, remote: true }), /default browser opens instead/);
    assert.match(capabilityLine(chrome, { ...context, remote: true, ownWindow: false }), /^on your computer, own window/);
    assert.match(capabilityLine(chrome, { ...context, ownWindow: false }), /own window for debugging WebAssembly/);
    assert.match(capabilityLine(firefox, { ...context, ownWindow: false }), /own window for debugging WebAssembly/);
  });

  it("promises nothing for a browser that keeps its everyday profile", () => {
    const arc = { id: "custom:Arc", name: "Arc", family: "other" as const };
    const work = { id: "custom:Work", name: "Work", family: "firefox" as const, args: ["-P", "work"] };
    assert.match(capabilityLine(arc, context), /not closed with the program/);
    assert.match(capabilityLine(work, context), /not closed with the program/);
    assert.match(capabilityLine({ ...work, family: "chromium", args: ["--user-data-dir=/x"] }, { ...context, remote: true }), /default browser opens/);
  });

  it("offers to open no browser, but never on its own", () => {
    assert.match(capabilityLine(NO_BROWSER, { ...context, remote: true }), /only starts the program/);
    assert.equal(preferredBrowser([NO_BROWSER]).id, "default");
  });

  it("says that the default browser is not closed, and Safari only in a window of its own", () => {
    const [byDefault, safari] = findBrowsers(fakeEnv("darwin", {}, ["/Applications/Safari.app"]));
    assert.match(capabilityLine(byDefault, context), /not closed with the program/);
    assert.match(capabilityLine(safari, { ...context, ownWindow: true }), /everyday logins, closes with the program/);
    assert.match(capabilityLine(safari, { ...context, ownWindow: false }), /not closed with the program/);
  });
});
