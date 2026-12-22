// The VS Code profile the integration tests and the performance run (test/perf/) share: it stays
// between runs, so the downloaded Roslyn server and debugger stay cached.

import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { isVsCodium } from "../../scripts/vscodium/release.js";

const root = path.resolve(__dirname, "..", "..");
const testRoot = path.join(root, ".vscode-test");

/**
 * VS Code's profile. It stays between runs, so the downloaded Roslyn server and debugger stay
 * cached. VS Code opens a Unix socket in it (`1.15-main.sock`), and a socket path longer than
 * about 103 bytes fails with `listen EINVAL` on macOS; in a deep checkout such as a CI runner's
 * the profile then goes to a per-checkout folder in the temp directory, as Microsoft's runner
 * shortens its path for the same reason.
 *
 * VSCodium (CSE_VSCODE_PATH) gets its own profile, so neither editor reads what the other one wrote.
 */
const SOCKET_PATH_LIMIT = 103;
export const userDataDir = (() => {
  const codium = isVsCodium(process.env.CSE_VSCODE_PATH) ? "-codium" : "";
  const inCheckout = path.join(testRoot, `user-data${codium}`);
  if (Buffer.byteLength(path.join(inCheckout, "1.15-main.sock")) <= SOCKET_PATH_LIMIT - 4) {
    return inCheckout;
  }
  return path.join(tmpdir(), `cse-it${codium}-${createHash("sha256").update(root).digest("hex").slice(0, 8)}`);
})();
