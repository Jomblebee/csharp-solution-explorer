// Finds new versions of the pins Dependabot cannot see (see pins.ts) and applies one:
//   npm run deps:check                      what is outdated; in GitHub Actions also the step
//                                           output `outdated` (a JSON list for a job matrix)
//   npm run deps:apply -- <name> <version>  sets the pin and, if users notice it, adds a CHANGELOG
//                                           entry
//
// .github/workflows/dependency-updates.yml runs both every night and opens one pull request per
// new version; the integration tests on that pull request decide whether it is merged. Nothing
// here commits or pushes.

import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addChangedEntry,
  checkedVersion,
  latestLtsMajor,
  PINS,
  readVersion,
  roslynFromVsCodeCSharp,
  writeVersion,
  type Pin,
} from "./pins.js";
import { versionOfTag } from "../prCheck/codeqlBundle.js";

const repoRoot = join(__dirname, "..", "..");
const read = (file: string): string => readFileSync(join(repoRoot, file), "utf8");

async function get(url: string, headers: Record<string, string> = {}): Promise<string> {
  const response = await fetch(url, { headers: { "User-Agent": "csharp-solution-explorer-deps", ...headers } });
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }
  return response.text();
}

async function latestTag(repository: string): Promise<unknown> {
  const token = process.env.GITHUB_TOKEN;
  const release = await get(`https://api.github.com/repos/${repository}/releases/latest`, {
    Accept: "application/vnd.github+json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  });
  return (JSON.parse(release) as { tag_name?: unknown }).tag_name;
}

async function latest(pin: Pin): Promise<string> {
  switch (pin.name) {
    case "roslyn":
      return roslynFromVsCodeCSharp(await get("https://raw.githubusercontent.com/dotnet/vscode-csharp/main/package.json"));
    case "netcoredbg":
      return String(await latestTag("Samsung/netcoredbg"));
    case "codeql":
      return versionOfTag(await latestTag("github/codeql-action"));
    case "node":
      return latestLtsMajor(await get("https://nodejs.org/dist/index.json"));
  }
}

function changelogEntry(pin: Pin, from: string, to: string): string {
  return pin.name === "roslyn"
    ? `- **The bundled C# language server is now Roslyn \`${to}\`** (was \`${from}\`), the build\n  Microsoft's C# extension pins.`
    : `- **The bundled debugger is now netcoredbg \`${to}\`** (was \`${from}\`).`;
}

async function check(): Promise<void> {
  const outdated: { name: string; title: string; current: string; latest: string; source: string }[] = [];
  for (const pin of PINS) {
    const current = readVersion(pin, read(pin.file));
    const newest = checkedVersion(pin, await latest(pin));
    const state = newest === current ? "up to date" : `new: ${newest}`;
    process.stdout.write(`${pin.name}: ${current} (${state})\n`);
    if (newest !== current) {
      outdated.push({ name: pin.name, title: pin.title, current, latest: newest, source: pin.source });
    }
  }
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `outdated=${JSON.stringify(outdated)}\n`);
  }
}

function apply(name: string | undefined, version: string | undefined): void {
  const pin = PINS.find((p) => p.name === name);
  if (!pin || !version) {
    throw new Error(`usage: deps:apply -- <${PINS.map((p) => p.name).join("|")}> <version>`);
  }
  checkedVersion(pin, version);
  const source = read(pin.file);
  const current = readVersion(pin, source);
  if (current === version) {
    throw new Error(`${pin.name} is already pinned to ${version}`);
  }
  writeFileSync(join(repoRoot, pin.file), writeVersion(pin, source, version));
  if (pin.changelog) {
    writeFileSync(join(repoRoot, "CHANGELOG.md"), addChangedEntry(read("CHANGELOG.md"), changelogEntry(pin, current, version)));
  }
  process.stdout.write(`${pin.name}: ${current} → ${version}\n`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "check") {
    return check();
  }
  if (command === "apply") {
    return apply(args[0], args[1]);
  }
  throw new Error("usage: check | apply <name> <version>");
}

main().catch((error: unknown) => {
  process.stderr.write(`\n✗ ${error instanceof Error ? error.message : String(error)}\n\n`);
  process.exit(1);
});
