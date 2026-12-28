# Contributing

Thanks for taking the time. This is a small project, so the process is short. Please keep to the
[code of conduct](CODE_OF_CONDUCT.md).

## Setup

Node.js in the version of `.nvmrc` (`nvm use` picks it up; CI reads the same file), then:

```bash
npm ci
```

Press `F5` in VS Code to launch the Extension Development Host. The `Run Extension` configuration
opens `samples/TaskFlow`: four projects and four test projects (MSTest, xUnit v3 and TUnit on
Microsoft.Testing.Platform, xUnit v2 on classic VSTest; NUnit is supported but has no fixture), in
three solutions — `TaskFlow.sln`, `TaskFlow.slnx` and `Nested/Nested.slnx` — so the start page and
Switch Solution… have something to choose from. See `samples/TaskFlow/tests/README.md`. To open a different folder instead, set `SOLUTION_EXPLORER_TEST_FOLDER` and use
the `Run Extension (custom folder)` configuration.

`samples/CSharpSolutionExplorer.Sample` is the second fixture: it carries both a classic `.sln` and
a `.slnx` of the same projects, which is what solution-format handling is tested against by hand.

## Verifying a change

All four must pass before a pull request (CI runs them):

```bash
npm run check-types
npm run lint
npm test
npm run notices:check
```

`npm run lint` runs Oxlint with `--deny-warnings`, so a warning fails the build just like an error. Do
not silence a rule repo-wide to get past it; either fix the code or add a targeted
`// oxlint-disable-next-line` with a one-line reason.

Anything user-visible also needs a pass in the Extension Development Host — the tree view, context
menus and commands are not covered by the unit tests.

### Everything GitHub checks, before the pull request

```bash
npm run pr:check                       # all of it, 15 to 20 minutes
npm run pr:check -- codeql             # one part; also quick, local, linux, linux:ui, ...
npm run pr:check -- linux:ui --ui "tree: Copy" --cpus 1   # a few UI checks on a slow Linux
```

runs the four checks above side by side, then one after the other CodeQL, the integration and UI
tests on your system, and the unit, integration and UI tests again in a Linux container. It ends with
one line per part; the full logs are in `.vscode-test/pr-check/`. Exit code 0 means everything
passed, 1 that something failed, 2 that a part could not run, for example without Docker.
`-- --help` lists the options.

- **CodeQL** scans the working tree, including uncommitted changes, with the queries of GitHub's
  default setup, and lists only what is new since the branch left `main` (`git fetch` first if yours
  is old). `✘` marks alerts that fail the check on GitHub (security "high" and above, other rules
  "error"), `!` those it only shows. Languages without a changed file are left out.
- **CodeQL's licence.** The queries are open source, the tool is not. Its
  [terms](https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md) allow analysing code
  under an open-source licence, such as this repository and public forks of it, but not a private
  copy with code of your own that is not open source. It is therefore optional, never a dependency,
  and downloaded from GitHub (about 880 MB on macOS, 3 GB unpacked) only after you agree, or with
  `--download`, into your user cache folder (macOS: `~/Library/Caches/csharp-solution-explorer`).
- **Linux** needs Docker with about 2.5 GB of free space for the image, which is built on first use after
  the same question, and 6 GB of memory. The container gets a copy of the working tree, works in
  memory and is removed afterwards. It gets two CPUs, which on an Apple M chip makes the UI tests about
  as slow as on GitHub, so that tests that depend on speed show up; repeat a suspicious one with
  `linux:ui --ui <text>`, also with `--cpus 1`. It has your machine's processor architecture, GitHub's
  runner is x64.
- **Not covered:** Windows, and the dependency review. To run the tests on all three systems before
  the pull request, push the branch and start `gh workflow run integration.yml --ref <branch>`.

To run the quick part before every push, add a `.git/hooks/pre-push` with `npm run pr:check -- quick`;
the repository does not install one.

### Integration tests in a real VS Code

```bash
npm run test:integration
```

starts a real VS Code with the extension, its own profile under `.vscode-test/` and a copy of
`samples/TaskFlow`, and checks what otherwise needs a manual pass, from activation and the tree to
the language server, the Test Explorer and the debugger; `test/integration/suite/` has one file per
area. On Linux it runs on a virtual display (`xvfb-run`) when
one is installed. On macOS it stays in the background: the run uses a copy of VS Code below
`.vscode-test/background/` that cannot take the focus and whose windows are transparent
(`test/integration/background.ts`). `CSE_IT_SHOW=1` shows the window instead. It needs the .NET SDK. The first run
downloads VS Code (unless `CSE_VSCODE_PATH` points to an installed one), the Roslyn server and
netcoredbg into `.vscode-test/`; later runs reuse them. `CSE_IT_GREP=<text>` runs only the tests
whose name contains the text, plus each scenario's setup test that waits for the language server
(`scenarioSetup`), so a single test never starts against a server that is still loading. The log of every output channel ends up under `.vscode-test/logs/`,
and the run prints their paths.

A third VS Code start, the `mscsharp` scenario, runs language-server tests ported from
[dotnet/vscode-csharp](https://github.com/dotnet/vscode-csharp) (`test/integration/suite/vscode-csharp/`)
against a copy of their `slnWithCsproj` test project (`test/integration/assets/vscode-csharp/`). Their
tests check exact lines and columns, so leave those asset files unchanged. `CSE_IT_SCENARIOS=mscsharp`
runs only that start. `CSE_VSCODE_VERSION=insiders`, `minimum` (the oldest supported, `engines.vscode`) or a version such as
`1.100.0` tests against another VS Code than the latest stable.

To run them in VSCodium instead (the nightly run does, on all three systems):

```bash
export CSE_VSCODE_PATH="$(npm run -s vscodium)"   # PowerShell: $env:CSE_VSCODE_PATH = npm run -s vscodium
npm run test:integration
```

`npm run vscodium` downloads the latest release (`-- <version>` for another one) into
`.vscode-test/`, verifies its SHA-256 and prints the executable's path. VSCodium has its own test
profile, so the first run downloads the Roslyn server and netcoredbg once more. `CSE_VSCODE_PATH`
wins over `CSE_VSCODE_VERSION`; unset it to go back to VS Code.

### Finding tests that fail now and then

```bash
npm run test:night                            # the oldest supported VS Code and VSCodium, three rounds each
npm run test:night -- minimum --rounds 10 --grep "Nested files"
```

runs the integration tests again and again and says at the end which test failed how often. On macOS it
uses the slow cores only, because most such failures need a slow machine, as GitHub's are, and it keeps the
Mac awake. It takes hours, so leave it running overnight; the report so far is in
`.vscode-test/night-run/report.txt`, next to the output of every round. It needs no window of yours, but
the tests measure time: do not run it beside other heavy work. It does not replace the nightly run on
GitHub, which also covers Windows, Linux and VS Code insiders.

### UI tests over the DevTools protocol

The integration tests call the extension's API; the UI tests in `test/ui/` operate the window like a
user instead: a real VS Code with the extension and a copy of `samples/TaskFlow`, driven over the
Chrome DevTools Protocol.

```bash
npm run test:ui                  # smoke test and every area in test/ui/areas/
npm run test:ui -- smoke         # only the quick check: tree, context menu, Properties, Options
npm run test:ui -- "tree: New"   # only checks whose "area: name" contains the text; --serial: one window at a time
npm run test:ui -- --vsix        # build the .vsix, install it into a throwaway profile, run the smoke test
npm run ui -- start              # or try things by hand, then: click <text>, rightclick <text>,
npm run ui -- screenshot ui.png  # hover <text>, type <text>, key <combo>, command <palette text>,
npm run ui -- stop               # text; "start --language-server" keeps IntelliSense on
```

The areas cover actions that change files: each check clicks through the window and compares the
whole workspace with what is expected. Areas run side by side, each in its own window; a failed
check leaves a screenshot in `.vscode-test/ui/failures/`, and the window logs are in
`.vscode-test/ui/logs/`. When you add one, keep in mind:

- Wait for conditions, never for a fixed time.
- Input can get lost: a panel or the tree is rebuilt, a menu closes, a box is still loading. Use the
  helpers, which check that it arrived and repeat only what did not. `CSE_UI_SLOW=6` runs the windows
  on a sixth of the CPU to look for such places.
- A defect the test finds goes into `knownBug(description, actual, expected)`: it passes while the
  defect is there and fails once it is fixed.
- Checks that delete carry `skip: trashSkip`. On macOS the test copy of the editor moves deleted
  files into the run's folder instead of your Trash.
- NuGet checks use a package feed in the workspace and a test double for the nuget.org requests
  (`test/ui/fakeNuget.ts`); they need no network.

In CI the job "UI tests" of `integration.yml` runs them on the three systems; it is not required.

Set `CSE_VSCODE_PATH` to the Electron executable to test VSCodium (on macOS
`VSCodium.app/Contents/MacOS/VSCodium`); unset, the VS Code of the integration tests is used
(`CSE_VSCODE_VERSION` works here too). It needs a desktop session. On macOS you do not see the
window, as in the integration tests; look at it with `npm run ui -- screenshot`, or start with
`CSE_IT_SHOW=1` to get a normal window.

The debugging port gives any local program full control over that window. It is therefore bound to
127.0.0.1 and only ever opened with a fresh, throwaway profile below `.vscode-test/ui/`; do not add
it to the VS Code you work in. Run `npm run ui -- stop` when you are done.

### Screenshots

```bash
npm run screenshots
```

starts VS Code from `.vscode-test/` on a virtual display with a copy of the TaskFlow sample, arranges
each scene and writes `resources/screenshots/*.png`, the images the README shows, and
`resources/walkthrough/*.png`, the smaller cut-outs of the walkthrough (`contributes.walkthroughs`).
The README images stay out of the package, the walkthrough's ship in it. Linux only, with
`xvfb-run`. Run it after a change that is visible in one of them; the scenes live in
`scripts/screenshots/director.ts`, the start-up in `scripts/screenshots/run.ts`.

### Pinned versions

Every pinned version is written in one place; `test/scripts/versionPins.test.ts` fails when a copy
appears where it would go stale:

| Version | Its one place | Also follows it |
| --- | --- | --- |
| Oldest supported VS Code | `engines.vscode` in `package.json` | nightly run (`minimum`); the test names `@types/vscode` and the README until they agree |
| Node.js for development and CI | `.nvmrc` | every workflow (`node-version-file`); the nightly dependency updates |
| Roslyn language server | `ROSLYN_LS_VERSION` | the nightly dependency updates |
| netcoredbg | `NETCOREDBG_VERSION` | the nightly dependency updates |
| CodeQL of `npm run pr:check` | `CODEQL_VERSION` | the nightly dependency updates |

netcoredbg has a second, fixed version for Linux systems with an older glibc,
`NETCOREDBG_OLDER_GLIBC_VERSION` in `src/debug/netcoredbgPackage.ts`. CI runs on a new system and
does not notice when a netcoredbg update needs a newer glibc: check `NETCOREDBG_MIN_GLIBC` there
(`objdump -T netcoredbg` of the Linux asset) before merging one.

npm packages and GitHub Actions are kept in step by Dependabot; the .NET SDK for the tests is named
once, in `integration.yml`. The Linux image of `npm run pr:check` reads it and `.nvmrc`; its Ubuntu
release is in `scripts/prCheck/linux/Dockerfile` and follows `ubuntu-latest` by hand.

### What runs when on GitHub

| Workflow | Pull request into `main` | Push to `main` | Every night | Required to merge |
| --- | --- | --- | --- | --- |
| CI (`ci.yml`): unit tests, types, lint, licenses, dependency review | ✅ | ✅ (no dependency review) | – | ✅ |
| Integration (`integration.yml`) on Linux, Windows, macOS, VS Code stable | ✅ | ✅ | – | ✅ |
| Integration against VS Code insiders, the minimum (`engines.vscode`) and the latest VSCodium | – | – | ✅ | – |
| Dependency updates (`dependency-updates.yml`): new Roslyn, netcoredbg, Node.js LTS or CodeQL → pull request | – | – | ✅ | – |
| CodeQL (default setup) | ✅ | ✅ | weekly | ✅ |
| Release (`release.yml`) | – | ✅ for a new version | – | – |

A branch without a pull request runs nothing by itself; start a workflow on it by hand with
`gh workflow run integration.yml --ref <branch>`. A failed nightly run is mailed by GitHub.

Dependabot cannot see the Roslyn language server and netcoredbg, which are downloaded at run time,
nor Node.js in `.nvmrc`, nor the CodeQL of `npm run pr:check`. `npm run deps:check` shows whether any
has a new version (Roslyn: the build Microsoft's C# extension pins; netcoredbg: Samsung's latest
release; Node.js: the newest LTS major; CodeQL: the latest bundle of `github/codeql-action`);
`npm run deps:apply -- <name> <version>` sets the pin and, for Roslyn and netcoredbg, the CHANGELOG
entry. The nightly workflow does both and opens one pull request per
new version, with a checklist to look for new features worth offering; merge it when its checks
are green and the list is done. Closing it skips that version (its branch stays
and marks it as proposed); a newer version closes the open pull request of the older one.

Optional:

```bash
npm run test:coverage   # node --experimental-test-coverage, reports on loaded src/ files only
npm run vsix            # packages into artifacts/
```

## Tests

`test/` mirrors `src/` one to one — a test for `src/solutionExplorer/parsers/slnParser.ts` lives at
`test/solutionExplorer/parsers/slnParser.test.ts`. Keep that structure when adding files.

The test runner is `node --test` via `tsx`, no framework. Two things to know:

- **No test imports `vscode`.** The module only exists inside the extension host, so anything worth
  testing is pulled out into a plain function first and the vscode call stays a thin shell around
  it. Keep it that way.
- The glob in the `test` script must stay quoted (`"test/**/*.test.ts"`). npm runs scripts through
  `sh`, where `**` without `globstar` behaves like `*` — unquoted, nested test folders are silently
  skipped and the run still exits 0.

## The start-up hook

`resources/startupHook/` holds a small .NET library that makes a program started in a terminal wait for
the debugger. It is committed as built, so nobody needs the network or a build for it. After a change in
`src/debug/startupHook/`, run `npm run startup-hook` and commit the result; an integration test compares
the two.

## Samples

The sample solutions are build fixtures, and their build output is git-ignored:

```bash
npm run sample:clean            # remove every bin/ and obj/ under samples/
npm run sample:reset-coverage   # strip coverage packages so the "Add & Continue" prompt reappears
```

`npm run sample:reset-coverage -- --with-coverage` does the opposite: it pre-installs the coverage
packages so a run collects coverage without prompting.

### A large repository for the Error List

Two tools reproduce what the Error List does with the tens of thousands of entries a large
repository produces, and a test keeps it quick:

```bash
npm run bench:error-list                          # 1000, 20000, 50000 entries, median of 5 runs
npm run bench:error-list -- 5000 100000 --runs 3  # other counts and runs
npm run bench:error-list -- --save before         # keep the result (.bench/, git-ignored) …
npm run bench:error-list -- --compare before      # … and compare a later run with it, step by step
npm run sample:error-list-stress                  # writes samples/ErrorListStress: 40 projects × 50 files
npm run sample:error-list-stress -- --projects 80 --files 100 --errors 20
```

- `bench:error-list` opens `scripts/errorList/harness.html` (the list's webview with made-up
  entries) in a headless Chrome and times each step a user takes: the first draw, a refresh,
  sorting, the severity toggles, search, grouping, a column filter, selecting a row. A step is timed
  to a tenth of a millisecond, from the action until the table is laid out (script, style and
  layout; painting is left out). An error in the list's script fails the run instead of looking
  fast. It needs Chrome or Chromium (`CHROME_PATH` names another). The numbers depend on the
  machine: compare runs on the same one, before and after a change with `--save` and `--compare`.
  `harness.html?n=50000` opened in a browser lets you try the list by hand.
- `test/errorList/errorListPerformance.test.ts`, part of `npm test`, runs the same steps with
  50,000 entries and fails when a step takes longer than 500 ms (median of 3 runs; a developer
  machine needs under 50 ms, a GitHub runner about 200 ms), when the page holds more than a
  screenful of rows, or when a step shows the wrong entries. It prints each step's time, so the CI
  log shows how much room is left. It is
  skipped on a machine without Chrome, but not in CI, where the runners have it.
- `sample:error-list-stress` writes a git-ignored solution that is full of compiler warnings,
  .NET analyzer rules (all of them on), code-style messages and a few errors, about 20 entries per
  file. Open it with the launch configuration **Run Extension (Error List stress solution)**, then
  build it or let the language server analyse it.

### How long the extension takes in a large repository

`bench:extension` measures the extension itself, not just the Error List, in a real VS Code:

```bash
npm run bench:extension                            # 20 projects × 50 files (about 47,000 diagnostics)
npm run bench:extension -- --projects 40 --files 50
npm run bench:extension -- --save before           # keep the result (.bench/, git-ignored) …
npm run bench:extension -- --compare before        # … and compare a later run with it
```

It writes the stress solution to `.vscode-test/perf-workspace`, opens it in the VS Code the
integration tests download (same profile, so the language server is downloaded once) and plays
five phases: open and let the language server analyse everything, show the Error List and expand
ten projects, build the solution, ten edits in a file one second apart, and twenty idle seconds.
For each phase it prints how often each instrumented spot ran, how long it took in all and at
most, and how long the extension host was blocked (event-loop delay, p99 and max).

The spots are counted by `src/shared/perfStats.ts` (`timed`, `timedAsync`, `count`): two clock
reads per call, no logging. The run reads them with the internal command
`csharpSolutionExplorer.internal.perfStats`. Wrap a new hot path in `timed` to see it in the
report. The numbers depend on the machine and on the language server: compare runs on the same
machine.

## Commits and pull requests

[Conventional Commits](https://www.conventionalcommits.org/), with the feature area as the scope:

```
feat(testExplorer): collect code coverage
fix(solutionExplorer): keep folder nesting after a move
refactor(shared): extract debounce and add process-tree helpers
docs(readme): update screenshots
chore(lint): fail the lint script on any eslint warning
```

One logical change per pull request. Update `CHANGELOG.md` when the change is visible to users.

## Releasing

Every change that users notice gets an entry under `## [Unreleased]` in `CHANGELOG.md`, in the
pull request that makes it (`### Added`, `### Changed`, `### Fixed`, `### Security`, …). Mark an
entry `**Breaking:**` when it breaks existing setups.

To release, on an up-to-date `main`:

```bash
npm run release:prepare
```

It reads the version from the unreleased entries (only fixes and security fixes → patch; anything
added, changed, deprecated or removed → minor; a `**Breaking:**` entry → major), sets it in
`package.json` and `package-lock.json`, renames `[Unreleased]` to `[x.y.z] - <today>` and commits
that on a branch `release/vx.y.z`. `npm run release:prepare -- minor` (or `patch`, `major`, `1.2.3`)
overrides the version. The script pushes nothing.

Push the branch and open a pull request into `main`. Merging it releases: the Release workflow
(`.github/workflows/release.yml`) sees a version without a tag, creates the tag `vx.y.z` and the
GitHub release with the VSIX and the CHANGELOG section as notes, and publishes to the VS
Marketplace and Open VSX. Both stores use trusted publishing, so no publishing token is stored
anywhere: a policy on the Marketplace publisher page and a trusted publisher on open-vsx.org
(user settings → Trusted publishers, namespace `jomblebee`) name this repository and `release.yml`,
so the workflow file keeps that name. If one store fails, "Re-run failed jobs" retries only that
one.

## Reporting problems

Bugs and feature requests go through the [issue templates](.github/ISSUE_TEMPLATE). Security
vulnerabilities do **not** — see [SECURITY.md](SECURITY.md).
