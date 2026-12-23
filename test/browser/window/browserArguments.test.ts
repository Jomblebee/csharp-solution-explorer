import * as assert from "node:assert/strict";
import { test } from "node:test";
import type { Browser, BrowserFamily } from "../../../src/browser/types.js";
import { chromiumArguments, chromiumPrivateSwitch, namesOwnProfile, windowArguments } from "../../../src/browser/window/browserArguments.js";

const browser = (family: BrowserFamily, extra: Partial<Browser> = {}): Browser => ({ id: family, name: family, family, executable: "/b", ...extra });
const url = "http://localhost:5000/a?b=$&";
const request = { url, privateWindow: false, platform: "linux" as NodeJS.Platform };

test("our Chromium window starts empty, with its own profile and a pipe", () => {
  const args = chromiumArguments(browser("chromium"), { profileDir: "/p q", privateWindow: false, platform: "linux", extraArgs: ["--x"] });
  assert.deepEqual(args, ["--user-data-dir=/p q", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--x", "about:blank"]);
});

test("an app window of a custom Chromium entry starts empty too", () => {
  const args = chromiumArguments(browser("chromium", { args: ["--app={url}"] }), { privateWindow: false, platform: "linux" });
  assert.equal(args.at(-1), "--app=about:blank");
});

test("each Chromium browser has its own private switch", () => {
  const of = (executable: string, id = "custom:x"): string => chromiumPrivateSwitch(browser("chromium", { id, executable }));
  assert.equal(of("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"), "--inprivate");
  assert.equal(of("", "edge"), "--inprivate");
  assert.equal(of("/usr/bin/opera"), "--private");
  assert.equal(of("/usr/bin/brave"), "--incognito");
});

test("the everyday Chromium gets no profile", () => {
  assert.deepEqual(windowArguments(browser("chromium"), request), [url]);
});

test("Firefox: own profile, private window, and no launcher on Windows", () => {
  const firefox = browser("firefox");
  assert.deepEqual(windowArguments(firefox, { ...request, profileDir: "/p" }), ["-no-remote", "-profile", "/p", url]);
  assert.deepEqual(windowArguments(firefox, { ...request, profileDir: "/p", privateWindow: true, platform: "win32" }), [
    "-no-remote",
    "-profile",
    "/p",
    "-wait-for-browser",
    "-private-window",
    url,
  ]);
  assert.deepEqual(windowArguments(firefox, request), ["-new-window", url]);
});

test("Ladybird: own profile and private window", () => {
  assert.deepEqual(windowArguments(browser("ladybird"), { ...request, profileDir: "/p", privateWindow: true }), [
    "--profile-path",
    "/p",
    "--new-window",
    "--private",
    url,
  ]);
});

test("custom arguments place the address where they say", () => {
  assert.deepEqual(windowArguments(browser("other", { args: ["-u", "{url}", "-z"] }), request), ["-u", url, "-z"]);
  assert.deepEqual(windowArguments(browser("other", { args: ["-z"] }), request), ["-z", url]);
});

test("arguments that choose a profile are recognised, so that browser is never ended", () => {
  const names = (family: BrowserFamily, ...args: string[]): boolean => namesOwnProfile(browser(family, { args }));
  for (const arg of ["--user-data-dir=/home/me", "-user-data-dir=/x", "/user-data-dir=C:\\x"]) {
    assert.ok(names("chromium", "--x", arg), arg);
  }
  for (const arg of ["-P", "-p", "--P", "-profile", "--profile", "--profile=/x", "-ProfileManager"]) {
    assert.ok(names("firefox", arg, "me"), arg);
  }
  assert.ok(names("ladybird", "--profile-path", "/x"));
  assert.ok(!names("chromium", "--profile-directory=Work", "--app={url}"));
  assert.ok(!names("firefox", "-private-window", "--kiosk"));
  assert.ok(!namesOwnProfile(browser("chromium")));
});
