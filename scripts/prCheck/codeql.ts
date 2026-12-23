// The CodeQL part of `npm run pr:check`: the scan of GitHub's default setup (the default queries,
// no build), of the working tree and of the commit the branch started from, so that only what the
// branch adds is reported.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { availableParallelism, homedir, totalmem } from "node:os";
import * as path from "node:path";
import { Readable, type Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import * as zlib from "node:zlib";
import { parseChecksum } from "../vscodium/release.js";
import { ALL_LANGUAGES, blocks, changedLanguages, describeAlerts, newAlerts, readAlerts, type Alert, type Language } from "./codeqlAlerts.js";
import { bundleAsset, bundleUrl, CODEQL_TERMS, CODEQL_VERSION, toolCache } from "./codeqlBundle.js";
import type { Options, Result } from "./parts.js";
import { copyCommit, copyTree, finished, git, root } from "./snapshot.js";

const cache = path.join(toolCache(process.platform, process.env, homedir()), "codeql");
const installed = path.join(cache, CODEQL_VERSION);
const executable = path.join(installed, "codeql", process.platform === "win32" ? "codeql.exe" : "codeql");
const reports = path.join(root, ".vscode-test", "pr-check", "codeql");

/** What has to be downloaded first, as a question; undefined when the bundle is there. */
export function missingCodeql(): string | undefined {
  return existsSync(executable)
    ? undefined
    : `CodeQL ${CODEQL_VERSION} (${bundleAsset(process).megabytes} MB, about 3 GB unpacked) into ${cache}.\n` +
        `  GitHub's tool, not open source; free for analysing open-source code. Downloading it accepts its terms:\n  ${CODEQL_TERMS}`;
}

export async function installCodeql(): Promise<void> {
  const { name } = bundleAsset(process);
  const url = bundleUrl(name);
  const get = async (address: string): Promise<Response> => {
    const response = await fetch(address, { headers: { "User-Agent": "csharp-solution-explorer-pr-check" } });
    if (!response.ok) {
      throw new Error(`${address}: HTTP ${response.status}`);
    }
    return response;
  };
  // Missing in @types/node, which describes VS Code's older Node.js (see .github/dependabot.yml).
  const { createZstdDecompress } = zlib as unknown as { createZstdDecompress?: () => Duplex };
  if (!createZstdDecompress) {
    throw new Error("Unpacking CodeQL needs the Node.js version of .nvmrc");
  }
  mkdirSync(cache, { recursive: true });
  const staging = mkdtempSync(path.join(cache, "partial-"));
  try {
    const expected = parseChecksum(await (await get(`${url}.checksum.txt`)).text(), name);
    const archive = path.join(staging, name);
    console.log(`Downloading ${url}`);
    await pipeline(Readable.fromWeb((await get(url)).body as ReadableStream), createWriteStream(archive));
    const hash = createHash("sha256");
    await pipeline(createReadStream(archive), hash);
    const actual = hash.digest("hex");
    if (actual !== expected) {
      throw new Error(`SHA-256 mismatch for ${name}: expected ${expected}, got ${actual}`);
    }
    console.log("SHA-256 verified, unpacking");
    const unpacked = path.join(staging, "unpacked");
    mkdirSync(unpacked);
    const tar = spawn("tar", ["-xf", "-", "-C", unpacked], { stdio: ["pipe", "inherit", "inherit"] });
    await Promise.all([pipeline(createReadStream(archive), createZstdDecompress(), tar.stdin), finished("tar", tar)]);
    rmSync(installed, { recursive: true, force: true });
    renameSync(unpacked, installed);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** Where the branch left main, as far as this clone knows main. */
function defaultBase(): string {
  for (const main of ["origin/main", "main"]) {
    try {
      return git("merge-base", "HEAD", main).trim();
    } catch {
      // This clone has no such branch.
    }
  }
  throw new Error("Found neither origin/main nor main; name the commit to compare with: --base <commit>");
}

/** Scans the files `fill` puts into a folder; writes one report per language, <prefix><language>.sarif. */
async function scan(fill: (dir: string) => Promise<void>, languages: Language[], prefix: string, log: string): Promise<void> {
  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(path.join(cache, "work-"));
  // Leaves the machine usable, and is about what a GitHub runner has.
  const limits = [`--threads=${Math.min(4, availableParallelism())}`, `--ram=${Math.min(6144, Math.floor(totalmem() / 2 ** 21))}`];
  const codeql = async (...args: string[]): Promise<void> => {
    const output = createWriteStream(log, { flags: "a" });
    output.write(`\n$ codeql ${args.join(" ")}\n`);
    const child = spawn(executable, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pipe(output, { end: false });
    child.stderr.pipe(output, { end: false });
    await finished(`codeql ${args[0]} ${args[1]}`, child).finally(() => output.end());
  };
  try {
    const source = path.join(work, "src");
    await fill(source);
    const databases = path.join(work, "db");
    await codeql(
      "database", "create", databases, "--db-cluster", `--language=${languages.join(",")}`, "--build-mode=none", `--source-root=${source}`, ...limits,
    );
    for (const language of languages) {
      // Without a query suite this runs the one of the default setup, <language>-code-scanning.qls.
      // The database of "javascript-typescript" is called "javascript".
      const report = `${prefix}${language}.sarif`;
      await codeql(
        "database", "analyze", path.join(databases, language.split("-")[0]), "--format=sarif-latest", `--output=${report}.tmp`, ...limits,
      );
      renameSync(`${report}.tmp`, report);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export async function runCodeql(options: Options, log: string): Promise<Result> {
  const base = options.base ? git("rev-parse", "--verify", `${options.base}^{commit}`).trim() : defaultBase();
  const changed = [
    ...git("diff", "--name-only", "-z", "--no-renames", base).split("\0"),
    ...git("ls-files", "-z", "--others", "--exclude-standard").split("\0"),
  ].filter(Boolean);
  const languages = options.allLanguages ? ALL_LANGUAGES : changedLanguages(changed);
  if (languages.length === 0) {
    return { part: "codeql", state: "skipped", note: "no file changed that CodeQL scans" };
  }

  rmSync(reports, { recursive: true, force: true });
  mkdirSync(reports, { recursive: true });
  const headPrefix = reports + path.sep;
  await scan(copyTree, languages, headPrefix, log);
  const read = (prefix: string, language: Language): Alert[] => readAlerts(readFileSync(`${prefix}${language}.sarif`, "utf8"));
  const head = new Map(languages.map((language) => [language, read(headPrefix, language)]));

  // The base only matters where there is something to compare; its reports are kept per commit.
  const basePrefix = path.join(cache, `base-${CODEQL_VERSION}-${base}-`);
  const needed = languages.filter((language) => head.get(language)!.length > 0);
  const missing = needed.filter((language) => !existsSync(`${basePrefix}${language}.sarif`));
  if (missing.length > 0) {
    await scan((dir) => copyCommit(base, dir), missing, basePrefix, log);
  }
  const found = needed.flatMap((language) => newAlerts(head.get(language)!, read(basePrefix, language)));
  const blocking = found.filter(blocks).length;
  for (const line of describeAlerts(found)) {
    console.log(`  ${line}`);
  }
  if (found.length > 0) {
    console.log(`  Reports: ${path.relative(root, reports)}`);
  }
  const compared = `${languages.join(", ")}, compared with ${base.slice(0, 7)}`;
  return {
    part: "codeql",
    state: blocking > 0 ? "failed" : "ok",
    note: `${found.length} new alerts, ${blocking} that fail the check on GitHub (${compared})`,
  };
}
