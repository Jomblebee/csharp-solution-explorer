// Used by .github/workflows/release.yml. Prints the version from package.json and whether the
// CHANGELOG has its section, as `key=value` lines for $GITHUB_OUTPUT, and writes that section to the
// file given as the first argument (the GitHub release body).
//
//   node --import tsx scripts/release/notes.ts <notes-file>

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { releaseNotes } from "./changelog.js";

const repoRoot = join(__dirname, "..", "..");
const { version } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { version: string };
const notes = releaseNotes(readFileSync(join(repoRoot, "CHANGELOG.md"), "utf8"), version);
const notesFile = process.argv[2];
if (notesFile && notes) {
  writeFileSync(notesFile, `${notes}\n`);
}
process.stdout.write(`version=${version}\nhas-notes=${notes ? "true" : "false"}\n`);
