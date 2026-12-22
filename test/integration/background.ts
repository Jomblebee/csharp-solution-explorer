// Keeps test windows out of the way on macOS. VS Code activates itself when it shows its window,
// which takes the focus and switches Spaces; neither `open -g` nor a launch option prevents that.
// Test runs therefore start a private copy of the app, changed in two ways:
//  - LSBackgroundOnly in Info.plist: macOS never makes it the active app.
//  - A line added to its main.js: every window is fully transparent and ignores the mouse. Without
//    it the window still lies on top of a full-screen app. Screenshots over CDP are unaffected.
// CSE_IT_SHOW=1 uses the app itself, with a normal visible window; so does CI, where nobody is
// disturbed and the unmodified app is the better test.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import * as path from "node:path";

const INVISIBLE_WINDOWS = `
import { app as testApp } from "electron";
testApp.on("browser-window-created", (_event, window) => { window.setOpacity(0); window.setIgnoreMouseEvents(true); });
`;

const copies = path.resolve(__dirname, "..", "..", ".vscode-test", "background");

/**
 * The executable to start instead of `executable`: the same one inside the background-only copy of
 * its app. The copy (an APFS clone, so it takes no space) is renewed when the app changes. Returns
 * `executable` unchanged on other systems, with CSE_IT_SHOW=1, in CI and outside of an app bundle.
 */
export function backgroundExecutable(executable: string, extraMain = ""): string {
  if (process.platform !== "darwin" || process.env.CSE_IT_SHOW === "1" || process.env.CI) {
    return executable;
  }
  const match = /^(.*\/([^/]+\.app))(\/Contents\/MacOS\/[^/]+)$/.exec(realpathSync(executable));
  if (!match) {
    return executable;
  }
  const [, app, name, inside] = match;
  // A caller with its own additions to main.js gets its own copy, so two kinds of runs do not renew
  // each other's copy while it is in use.
  const dir = path.join(copies, createHash("sha256").update(app + extraMain).digest("hex").slice(0, 8));
  const stampFile = path.join(dir, "source");
  const plist = statSync(path.join(app, "Contents", "Info.plist"));
  const stamp = `${app}\n${INVISIBLE_WINDOWS}${extraMain}${plist.mtimeMs} ${plist.size} ${statSync(app + inside).mtimeMs}\n`;
  if (!existsSync(stampFile) || readFileSync(stampFile, "utf8") !== stamp) {
    rmSync(dir, { recursive: true, force: true });
    const draft = `${dir}.${process.pid}`;
    const copy = path.join(draft, name);
    mkdirSync(draft, { recursive: true });
    execFileSync("cp", ["-c", "-R", app, copy]);
    const info = path.join(copy, "Contents", "Info.plist");
    const plutil = (...args: string[]) => execFileSync("plutil", [...args, info]);
    plutil("-replace", "LSBackgroundOnly", "-bool", "YES");
    // Its own identity, and no file types or links: macOS must never open the user's files with it.
    plutil("-replace", "CFBundleIdentifier", "-string", "test.csharp-solution-explorer.background");
    for (const key of ["CFBundleDocumentTypes", "CFBundleURLTypes"]) {
      plutil("-replace", key, "-json", "[]");
    }
    appendFileSync(path.join(copy, "Contents", "Resources", "app", "out", "main.js"), INVISIBLE_WINDOWS + extraMain);
    // Changing the bundle broke the signature; an ad-hoc one is enough to run it here.
    execFileSync("codesign", ["--force", "--sign", "-", copy], { stdio: "pipe" });
    writeFileSync(path.join(draft, "source"), stamp);
    renameSync(draft, dir);
  }
  return path.join(dir, name) + inside;
}
