// Puts a VSCodium under .vscode-test/ for the integration tests (CSE_VSCODE_PATH):
//   npm run vscodium                 the latest release
//   npm run vscodium -- <version>    that release
//
// Downloads the archive for this system, verifies its SHA-256, unpacks it and prints the path of
// the executable (the only line on stdout); in GitHub Actions it also sets CSE_VSCODE_PATH for the
// following steps. A version that is already unpacked is used as it is. GITHUB_TOKEN, if set,
// avoids the API's rate limit for anonymous requests.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { assetName, checkedVersion, downloadUrl, executablePath, parseChecksum, unpackCommand } from "./release.js";

const testRoot = join(__dirname, "..", "..", ".vscode-test");
const USER_AGENT = "csharp-solution-explorer-vscodium";

async function get(url: string, headers: Record<string, string> = {}): Promise<Response> {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, ...headers } });
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }
  return response;
}

async function latestVersion(): Promise<string> {
  // The token goes to api.github.com only; the downloads below are anonymous.
  const token = process.env.GITHUB_TOKEN;
  const response = await get("https://api.github.com/repos/VSCodium/vscodium/releases/latest", {
    Accept: "application/vnd.github+json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  });
  return checkedVersion(((await response.json()) as { tag_name?: unknown }).tag_name);
}

async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** Downloads, verifies and unpacks into `target`, which only exists once all of that succeeded. */
async function install(version: string, target: string): Promise<void> {
  const asset = assetName(version, process);
  const url = downloadUrl(version, asset);
  const staging = mkdtempSync(`${target}.partial-`);
  try {
    const expected = parseChecksum(await (await get(`${url}.sha256`)).text(), asset);
    process.stderr.write(`Downloading ${url}\n`);
    const archive = join(staging, asset);
    const { body } = await get(url);
    await pipeline(Readable.fromWeb(body as ReadableStream), createWriteStream(archive));
    const actual = await sha256(archive);
    if (actual !== expected) {
      throw new Error(`SHA-256 mismatch for ${asset}: expected ${expected}, got ${actual}`);
    }
    process.stderr.write(`SHA-256 verified: ${actual}\n`);
    const app = join(staging, "app");
    mkdirSync(app);
    const [command, args] = unpackCommand(archive, app, process.platform, process.env.SystemRoot);
    const result = spawnSync(command, args, { stdio: ["ignore", 2, 2] });
    if (result.status !== 0) {
      throw new Error(`Unpacking with ${command} failed: ${result.error?.message ?? `exit code ${result.status}`}`);
    }
    if (!existsSync(executablePath(app, process.platform))) {
      throw new Error(`${asset} holds no ${executablePath(".", process.platform)}; did the archive layout change?`);
    }
    rmSync(target, { recursive: true, force: true });
    renameSync(app, target);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const requested = process.argv[2];
  const version = requested ? checkedVersion(requested) : await latestVersion();
  const target = join(testRoot, `vscodium-${process.platform}-${process.arch}-${version}`);
  const executable = executablePath(target, process.platform);
  process.stderr.write(`VSCodium ${version}\n`);
  if (existsSync(executable)) {
    process.stderr.write("Already unpacked.\n");
  } else {
    mkdirSync(testRoot, { recursive: true });
    await install(version, target);
  }
  if (process.env.GITHUB_ENV) {
    appendFileSync(process.env.GITHUB_ENV, `CSE_VSCODE_PATH=${executable}\n`);
  }
  process.stdout.write(`${executable}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`\n✗ ${error instanceof Error ? error.message : String(error)}\n\n`);
  process.exit(1);
});
