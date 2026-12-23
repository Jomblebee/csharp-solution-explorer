import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";
import { proxyCandidates } from "../../../src/browser/firefoxDebugging/debugProxyHost.js";

test("the debug proxy comes from the restored package of either kind of project", () => {
  const assets = (name: string): string =>
    JSON.stringify({ packageFolders: { "/n/": {}, "/f/": {} }, libraries: { [`${name}/10.0.8`]: { path: `${name.toLowerCase()}/10.0.8` }, "Other/1.0.0": { path: "other/1.0.0" } } });
  for (const kind of ["Server", "DevServer"]) {
    const name = `Microsoft.AspNetCore.Components.WebAssembly.${kind}`;
    assert.deepEqual(
      proxyCandidates(assets(name)),
      ["/n/", "/f/"].map((folder) => path.join(folder, `${name.toLowerCase()}/10.0.8/tools/BlazorDebugProxy/BrowserDebugHost.dll`)),
    );
  }
  assert.deepEqual(proxyCandidates(assets("Microsoft.AspNetCore.Components.WebAssembly")), []);
  assert.deepEqual(proxyCandidates("{}"), []);
});
