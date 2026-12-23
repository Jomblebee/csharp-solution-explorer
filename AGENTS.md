# Agent instructions

The goal: everything Visual Studio offers for .NET in VS Code — not a 1:1 copy but better, the way
Rider goes beyond it — with Razor/Blazor on par with C#. See `docs/roadmap.md`.

For every coding agent in this repository. Keep it short: it is loaded into every session. Detail
lives in `CONTRIBUTING.md` and `docs/`; this file says where, and what must not be broken.

## Repository map

A VS Code extension (TypeScript, bundled with esbuild) that brings a Visual Studio–style Solution
Explorer, the Roslyn C# language server, netcoredbg debugging, a Test Explorer and NuGet to VS Code.

- `src/<area>/`: `solutionExplorer`, `languageServer`, `debug`, `testExplorer`, `errorList`, `nuget`,
  `options`, `shared`. Pure logic (no `vscode` import, no IO) sits in its own modules so it is unit-testable;
  keep that split when adding code.
- `test/` mirrors `src/`; `test/integration/` starts a real VS Code (see below); `test/scripts/`
  tests `scripts/`.
- `scripts/`: release (`release:prepare`), dependency pins (`deps:check` / `deps:apply`), notices,
  the local pull request check (`pr:check`).
- `samples/TaskFlow`: the fixture solution the integration tests and F5 open.
- `docs/`: user docs per feature; `docs/design/`: design notes written before a larger feature.

## Read before working in…

| When you touch… | Read first |
| --- | --- |
| Anything (setup, tests, what CI runs when, pinned versions, releasing) | `CONTRIBUTING.md` |
| The language server, Razor | `docs/language-server.md`, `docs/razor-formatting.md` |
| Debugging | `docs/debugging.md` |
| The active solution, tree, pickers | `docs/design/active-solution.md` |
| The Test Explorer | `docs/test-explorer.md` |
| The Error List | `docs/error-list.md` |
| NuGet | `docs/nuget.md` |
| Options, settings | `docs/settings.md` |
| Code adapted from dotnet/vscode-csharp | `THIRD_PARTY_NOTICES.md` (MIT attribution) |

## Commands

```bash
npm ci
npm run check-types && npm run lint      # lint fails on any warning
npm test                                 # unit tests (node:test), seconds
npm run test:integration                 # real VS Code, three scenarios, ~2 min
npm run test:ui                          # clicks through a real VS Code (test/ui/), ~2 min
CSE_IT_SCENARIOS=several CSE_IT_GREP="formats a" npm run test:integration   # a few tests
npm run pr:check                         # all GitHub checks: CodeQL, tests here and on Linux
npm run notices:check                    # after adding or changing a runtime dependency
```

Integration variables: `CSE_VSCODE_PATH` (an installed VS Code), `CSE_VSCODE_VERSION`
(`stable`, `insiders`, `minimum`), `CSE_IT_SCENARIOS`, `CSE_IT_GREP`, `CSE_IT_SHOW=1`.
`npm run vscodium` downloads a VSCodium and prints the path for `CSE_VSCODE_PATH`.

## Rules

- **One home per version.** The oldest VS Code is `engines.vscode`, Node.js is `.nvmrc`, Roslyn is
  `ROSLYN_LS_VERSION`, netcoredbg is `NETCOREDBG_VERSION`. Never write one of them again in code,
  settings, workflows or docs; `test/scripts/versionPins.test.ts` fails if you do. Raising the VS
  Code minimum is a decision for the maintainer, not a routine bump.
- **Docs name no pins.** Documentation does not write the pinned Roslyn, netcoredbg or Node.js
  version; it points to where the pin lives (`ROSLYN_LS_VERSION`, `NETCOREDBG_VERSION`, `.nvmrc`).
- **Pins are deliberate.** Roslyn follows the build Microsoft's C# extension pins; never resolve
  "latest" at run time. New Roslyn and netcoredbg versions arrive as pull requests from the nightly
  dependency-updates workflow.
- **A new version is also a source of features.** With every update of a dependency or tool, read
  what changed since the old version and look for something users would gain. For the language
  server this is mandatory: compare what it offers with the feature table in
  `docs/language-server.md`, update the table, and list new features worth building in the pull
  request. Build them in a pull request of their own, or open an issue, so the update stays small.
- **Types match the minimum.** `@types/vscode` equals `engines.vscode`; an API newer than that
  needs a runtime check or a raised minimum, never a cast that hides it.
- **CHANGELOG.** Every change visible to users gets an entry under `## [Unreleased]`
  (`Added` / `Changed` / `Fixed` / `Security`); the release flow takes the version from it.
- **Adapted code.** Code or tests taken from dotnet/vscode-csharp (MIT) keep their attribution and
  get an entry in `THIRD_PARTY_NOTICES.md`.
- **Workflows.** Actions are pinned by commit SHA with the version in a comment; only GitHub-owned
  actions and `softprops/action-gh-release` are allowed. Jobs that do not push use
  `persist-credentials: false`; permissions start at `contents: read`.
- **Commits.** Conventional Commits with the area as scope (`fix(debug): …`); one logical change
  per pull request; merge commits only. GitHub deletes the head branch after the merge (repository
  setting); afterwards switch to `main`, pull, and delete the local branch with `git branch -d`.

## Tests

- A bug fix starts with a test that reproduces it: a unit test when the logic is pure, otherwise an
  integration test in `test/integration/suite/`.
- Integration tests run on Linux, Windows and macOS in CI and are required to merge. Write them so
  they pass on all three: compare text with normalised line endings, wait for state with
  `waitFor` instead of sleeping, and do not depend on how fast the machine is.
- A test that only works after the language server has loaded the solution belongs after the
  scenario's `scenarioSetup` test; `CSE_IT_GREP` keeps setup tests, so a filtered run stays valid.
- A known upstream bug is an inverted expectation with a link to the issue (see the netcoredbg
  exit code on macOS arm64 in `debugging.ts`), so the test turns red once the fix arrives. Do not
  skip or delete a failing test to get green.
- The ported vscode-csharp tests check exact positions: leave `test/integration/assets/vscode-csharp/`
  unchanged.

## Before handing off

1. `npm run check-types`, `npm run lint`, `npm test` pass; the relevant integration tests ran, or
   say why not.
2. CHANGELOG entry for user-visible changes; docs updated where behaviour changed.
3. Before a pull request is opened: `npm run pr:check` passes (CodeQL, tests here and on Linux). Fix
   new CodeQL alerts instead of dismissing them. Exit code 2 means a part did not run: say which one.
   Do not pass `--download` without the user's consent.
   Run all of it once; after a small fix only the affected parts again (`-- codeql`, `-- linux:ui`).
4. Report a real bug found on the way separately before fixing it, with what users see.
