[← Documentation](README.md)

# Test Explorer

C# test projects appear in VS Code's native **Testing** view. They are the test projects of the
[active solution](solution-explorer.md#the-active-solution), plus those of workspace folders without any
solution; a workspace with no solution at all is scanned for `*.csproj`, `*.fsproj` and `*.vbproj`
instead. Switching the solution switches the list. A project counts as a test project when it sets `<IsTestProject>true</IsTestProject>` or references a
package whose name contains `Microsoft.NET.Test.Sdk`, `xunit`, `nunit`, `mstest` or `tunit`. That
covers xUnit (v2 and v3), MSTest, NUnit and TUnit. The check reads the project file as text, with no
MSBuild evaluation, which keeps it cheap enough to redo whenever a project file changes.

Which backend runs a project is decided per project, from that same file. Projects on
**Microsoft.Testing.Platform** — recognised by `UseMicrosoftTestingPlatformRunner`,
`EnableMSTestRunner`, `EnableNUnitRunner` or `TestingPlatformDotnetTestSupport`, or by a reference
to `Microsoft.Testing.Platform`, `xunit.v3` or `tunit` — are driven over the platform's own server
protocol. Everything else runs through classic `dotnet test`. On the .NET 10 SDK, the VSTest-based
`dotnet test` no longer runs Microsoft.Testing.Platform v2 projects, and its MTP mode needs a
`global.json` opt-in ([Microsoft Learn](https://learn.microsoft.com/dotnet/core/testing/microsoft-testing-platform-migration-from-v1-to-v2#compatibility-with-vstest-based-dotnet-test));
the server protocol needs neither, so these projects work on any SDK. Classic VSTest projects run
through `dotnet test` on the .NET 10 SDK as before.

- **Microsoft.Testing.Platform projects** are built first, then started as `dotnet <project>.dll
  --server` and talked to over a loopback TCP socket with JSON-RPC: `initialize`, then
  `testing/discoverTests` or `testing/runTests`, then a stream of per-test notifications. Tests are
  listed as soon as a project is expanded, a filtered run sends exactly the selected tests back to
  the host, and results appear while the run is still going.
- **Classic VSTest projects** run `dotnet test --logger trx --results-directory <temp> --nologo` and
  are read back from the newest `.trx` once the process exits. There is no server to query, so test
  methods only appear after the first run; a selection becomes a
  `--filter FullyQualifiedName=…|…` expression.
- **Debugging a single test** works on both backends and always attaches the extension's netcoredbg. A
  VSTest run is started with `VSTEST_HOST_DEBUG=1` and the test host's process id is read out of its
  own output; an MTP client declares itself a debugger provider and the host asks it to attach.
  Debug runs therefore force the `full` output level, because the attach depends on reading that
  output.
- **Data-driven tests** get one item per case, nested under a group node for the method. The method
  name is the display name with its trailing `(…)` cut off, which covers both xUnit's `Adds(a: 1)`
  and the `Adds (Todo)` form MSTest writes into a TRX. Failure messages and gutter icons are
  reported per case.
- **Run with Coverage** is a separate run profile. It needs
  `Microsoft.Testing.Extensions.CodeCoverage` on an MTP project and `coverlet.collector` on a
  classic one; if either is missing, one modal dialog per run offers **Add & Continue** or **Run
  without coverage** (dismissing it cancels the run). On MTP the version is derived from the
  `Microsoft.Testing.Platform` major the framework brought in, since a mismatched extension builds
  fine and then kills the host at startup — when no version can be derived, the extension says so
  instead of guessing. Coverage is collected as Cobertura XML, merged across projects, and shown as
  per-line highlighting in the editor.
- **Output** goes to two places. The Test Results panel gets a curated log — a header, build
  errors, failures and a final count — while the full, unfiltered host log is always in the
  **C# Tests** output channel. `csharpSolutionExplorer.testExplorer.outputVerbosity`
  (`summary` / `normal` / `full`) controls only the panel.
- **Multi-targeted projects** ask which target framework to use before a run, once per project, and
  can be skipped from that picker. Only concrete `netN.N` monikers are offered.
- **Refresh** happens on its own and keeps the tests and results already shown: changing a project
  file adds or removes projects in the list, and a project whose file or `.cs`, `.fs` or `.vb` code
  changed is discovered again on its next run, or when you collapse and expand it. While tests are
  running, all this waits for the run to end. The refresh button in the Testing view rebuilds the
  whole list.

## Test Run Dashboard

Starting a run opens a **Test Run** editor tab: one stacked progress bar, the passed/failed/skipped
counts, the elapsed time and an estimate of how much is left, over a project list, the failures, the
slowest tests of the run and a live activity feed. It is a view, not a second test runner — every
number comes from the same run the Testing view is driving, and the buttons (**Cancel run**,
**Re-run failed**, **Re-run all**) go through the same run profile a click in that view would.

- **A run that did not get to run is not a pass.** A project that does not build or start is marked
  as failed, and so is the run; a run that ends without an error and without a single result reads
  **No tests run**.
- **Closing the tab does not cancel the run.** The aggregation lives outside the panel, so reopening
  it mid-run (**C# Solution Explorer: Show Test Run Dashboard**) catches up to the current state
  instead of starting at zero.
- **The time estimate has two sources.** Early in a first run it extrapolates from the pace of the
  tests finished so far, measured from the first result rather than from the start, so a slow build
  does not poison it. Once the run's tests are known to the duration cache — which is written at the
  end of every run, per test, into workspace state — it instead sums what those tests cost last
  time and divides by the number of projects actually executing. That is why the second run of a
  suite shows a usable estimate within the first second. When neither basis holds it says
  `estimating…` rather than inventing a number.
- **Classic VSTest projects cannot be shown live.** They report every result at once when the run
  finishes, so their row shows an indeterminate bar and the host's latest output line as a
  heartbeat, and their tests only enter the totals at the end. While such a project is running the
  headline total reads `≥ N` and the shared estimate is withheld, because a floor cannot be
  extrapolated from. A filtered selection is exact on either backend and does count.
- `csharpSolutionExplorer.testExplorer.dashboard` decides when the tab opens: `onRun` (the default),
  `onFailure` — track everything, but only surface the panel once something fails — or `off`, which
  skips the aggregation entirely and leaves the command as the only way in.

## Known limits

Classic VSTest projects have no discovery step — the extension cannot ask `dotnet test` what
exists without running it, so a project stays empty until its first run. Re-running a single
data-driven case runs the whole method there as well, because a VSTest filter matches the method's
fully qualified name and not the display name of one case. A TRX file carries no source positions
either, so gutter icons and clickable locations for VSTest projects come from parsing the stack
trace of a failure. Project detection is textual: a `PackageReference` needs a literal `Include=`,
so packages that arrive through Central Package Management's `Update=` form or through an MSBuild
variable are not seen. Every MTP run and every MTP discovery builds the project first, and the
handshake has fixed timeouts — 90 seconds to connect, 30 seconds to answer `initialize`.

Only statement coverage is modelled; branch and condition data in the Cobertura report is
deliberately ignored. The check for the coverage package looks at the first target framework of a
multi-targeted project only. And `csharpSolutionExplorer.testExplorer.enabled` is read once when the
extension activates, so turning the Test Explorer on or off needs a window reload.

See [Settings](settings.md) for every `csharpSolutionExplorer.testExplorer.*` option.
