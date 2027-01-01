# Changelog

All notable changes to the "csharp-solution-explorer" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added

- **Adjust Namespaces...** on a project or folder lists the C# files whose namespace does not match their folder and
  changes the ones you pick, with the `using`s in other C# and Razor files. After moving C# files or Razor components in the
  Solution Explorer, a message offers it for the moved files.

## [0.25.1] - 2026-12-31

### Fixed

- **Run with Hot Reload** starts web projects again on computers with an ASP.NET Core HTTPS developer certificate.
  With the .NET SDK 10.0.1xx and 10.0.2xx it ended at once with *address already in use*.
- **F5 on Linux** finds the terminal of your desktop, also where there is no `x-terminal-emulator`, as on Fedora. When
  no external terminal works, the program runs in the integrated one and a message says why; it did not start at all.
- **New Razor components in a folder path with `#` or `;`**, such as `C# Projects`: other files find them, and Rename
  also renames the class in the `.razor.cs`. On Linux this could fail until the language server was restarted.

## [0.25.0] - 2026-12-30

### Added

- **Diagnostics window**: F5 opens it on the right, as in Visual Studio. It shows the memory, CPU and garbage
  collections of your program while it runs. **Open when debugging starts** in the window switches that off.
- **Memory snapshots** in the Diagnostics window: which objects take the memory, and what grew since the last snapshot.

### Changed

- Needs **VS Code 1.106** or newer (before: 1.98), the first version with room for extensions on the right.

### Security

- Updated the bundled `minimatch` to 11.0.31: certain file patterns could keep the CPU busy for a long time.

## [0.24.0] - 2026-12-29

### Added

- **C# shortcuts as in Visual Studio**: `prop`, `ctor`, `cw`, `foreach`, `try` and 22 more, each with Tab, or Tab twice
  after a C# keyword. The property ones and `cw` work in Razor files too.

### Fixed

- **Add Project Reference** no longer lets projects reference each other in a circle, which does not build; it names
  the references that already lead back.
- The **startup project** stays readable in a narrow side bar; the build configuration moves to a row of its own.
- **Options** and **Project Properties** show bold text, code and links in descriptions instead of raw `**` and backticks.

## [0.23.2] - 2026-12-29

### Changed

- **A click on a file in the Solution Explorer** shows it as a preview and leaves the keyboard in the tree, as in
  VS Code's own Explorer; a double click moves to the editor. Until now, pressing Delete after a click edited the code.
- **NuGet Package Manager**: selecting a package ticks the projects that have it, no longer every project of
  the solution.

### Fixed

- **F5** works again at once after a failed build. It did nothing until the "Build failed" notification was closed.
- **Test results stay** when a project file or the code changes, instead of disappearing from the Testing view.
- The **Test Run Dashboard** says **Failed** when a test project does not build or its run breaks off, not **Passed**.
- **Solution folders and projects** can no longer get a name the solution already has at that place, which left a
  solution that does not build (`MSB5004`).
- **Names with letters such as `Ü` or `é`** are accepted for new and renamed classes and components, and folder names
  with characters C# does not allow, such as `my-folder`, no longer give an invalid namespace.
- A **program that crashes in a terminal** shows its exit code, and an external window waits for Enter instead of
  closing with the error message. A program that ends right away no longer reports that it did not start.
- **Ctrl+C in a terminal** ends the program there (macOS and Linux). It went on running without its terminal, and a
  web app kept its port.
- Packages the SDK adds by itself no longer show up as installed or to be updated.

## [0.23.1] - 2026-12-29

### Fixed

- **Start Anyway**, for an address another program holds, no longer opens that program's page when yours
  takes more than five seconds to say its own address in the Debug Console.
- In Dev Containers and other remote windows, each start of the browser no longer leaves another dead entry in
  VS Code's **Ports** list.

## [0.23.0] - 2026-12-28

### Added

- **Run with Hot Reload**: save a file, and the running program has the change, without a restart. Start it with
  the flame next to ▶ above the Solution Explorer, from a project's context menu or from the Command
  Palette. It uses the chosen launch profile and opens the browser as Ctrl+F5 does; a change that cannot be
  applied restarts the program by itself. There are no breakpoints in this mode, and it needs the .NET 7 SDK or later.

## [0.22.0] - 2026-12-28

### Added

- **Logpoints and hit counts** for breakpoints. Until now both just stopped the program at every hit.
- **Readable collections while debugging**: `List`, `Dictionary`, `HashSet`, `Queue` and `Stack` show their
  count and items instead of internal fields, which are still there under **Raw View**. Large
  collections and arrays are shown in groups of a hundred.
- **Readable `DateTime`, `DateOnly`, `TimeOnly`, `TimeSpan` and `Guid`** instead of `{System.DateTime}`.
- **`.Length` of strings and arrays** in the watch window, the Debug Console and breakpoint conditions, and
  hovering now evaluates paths such as `person.Name.Length`.

### Fixed

- **Breakpoints on the first lines were skipped** when F5 starts the program in a terminal, which is the
  default, because the debugger attached only after the start. The program now waits for it before its
  first line. A program that crashes right there stops at the exception, instead of
  `Timed out waiting for the program to start in the external terminal`.

## [0.21.2] - 2026-12-28

### Fixed

- **The Solution Explorer could stay empty**, or empty below one node, until its next refresh when a file
  changed at the moment the open file was being selected in the tree. When you open two files right after
  each other, the second one is selected reliably now.
- **Stop sometimes did nothing at first**, mostly after Ctrl+F5 and a restart, because netcoredbg waited
  forever for the program's end. If it does not end within 3 seconds, the extension now ends it and the
  program itself, also when netcoredbg crashes while stopping. A program you only attached to keeps
  running.

## [0.21.1] - 2026-12-26

### Fixed

- **F5 on a program that needs more than 5 seconds to start** failed in the Debug Console with
  `Failed command 'configurationDone' : 0x80004005` and left the program behind. It is ended and
  started once more now; if that takes too long as well, a message says why.
- **A Chromium browser that ends right after its start** is started a third time after a short pause, and
  the **C# Debugger** output says how it ended.
- **Breakpoints in Blazor WebAssembly after a restart** were sometimes ignored in Chrome and its
  relatives, mostly on slow machines: the page was reloaded while the debugger was still reading the old
  one, which ended it. An empty page is shown until the debugger is there.

## [0.21.0] - 2026-12-23

### Added

- **Choose the browser for F5** with **Select Browser for F5** or the status bar item of a web
  startup project: Chrome, Edge, Firefox, Brave, Vivaldi, Opera, Chromium, Ladybird, Safari, the
  default browser or your own program, optionally in a private window; or no browser at all.
- **The browser belongs to the program**: F5 and Ctrl+F5 open it once the program answers, in every
  console mode; closing it ends the program, stopping the program closes it, and a restart keeps it.
  In dev containers and other remote windows this works with Chrome and Edge.
- **Blazor WebAssembly on F5**: C# breakpoints in the browser, start-up code included, for
  projects with and without a server, in Chrome and its relatives, Firefox and Ladybird.
- F5 warns before the start when another program already uses the address of the launch profile.

### Changed

- **Restart** builds the project first, also when the program runs in the Debug Console.

### Fixed

- **Ctrl+F5 no longer stops** at breakpoints, `Debugger.Break()` or unhandled exceptions; until now it
  behaved like F5.
- **F5 and Ctrl+F5 in a dev container** and other remote windows failed with the default settings,
  because no external terminal can be opened there. They use the integrated terminal now.
- Text left at the prompt of a reused debug terminal no longer becomes part of the start command.
- **F5 and Ctrl+F5 with the focus in the integrated terminal** start the program instead of being
  typed into the shell.
- **Restart** of a program in an external or integrated terminal failed with `0x80070057`, because
  current VS Code versions attached to the process that had just ended.

## [0.20.0] - 2026-12-23

### Added

- **Inlay hints, on by default**, in C# and Razor: parameter names before literal arguments such as
  `true`, `null` or `3`, and the type behind `var`. Set
  `csharpSolutionExplorer.languageServer.inlayHints.parameterNames` and `…inlayHints.types` to `none`
  to turn them off, or to `all` for more. Razor files showed more hints until now; they follow the
  same settings.
- **Format Document and format on save sort the `using` lines**, on by default. They only sort and
  never remove a line. Set `csharpSolutionExplorer.languageServer.formatting.sortUsings` to `false`
  to keep your order.
- **Settings for Go to Definition into libraries** (`…languageServer.navigation.*`), and the language
  server page says what it shows: original or decompiled code, or signatures. A library file left
  open over a server restart no longer fills with errors.
- **The reference count and test CodeLens can be turned off** with
  `csharpSolutionExplorer.languageServer.codeLens.references` and `…codeLens.tests`. Changing these
  or the inlay hint settings does not restart the language server.
- The language server page lists what the server offers, including call and type hierarchy.

### Fixed

- **The editor left out analyzers, defines and warnings that a build shows** when
  `Directory.Build.props` sets them under a condition on `$(Configuration)`. The language server now
  loads the projects with the chosen build configuration, and restarts when you pick another one. The
  **Debug Test** CodeLens follows that configuration too.
- **A menu entry chosen while the Solution Explorer was reloading could act on another node.** With
  a folder selected, **Delete** on a file could offer to delete that folder; **Cut**, **Copy** and
  **Paste** did nothing. Such a click now does nothing and says so, and saving a file no longer
  reloads the tree.
- **The Solution Explorer no longer stays partly empty** after switching to it. When files had changed
  while another view was shown, a solution, folder or project could come up empty, the open file was
  not selected, and **Rename** and **Delete** did nothing until the tree was reloaded.
- A paste that took a while to move its files no longer empties what was cut or copied meanwhile.
- **A file with nested files is one unit**, such as a `.razor` with its `.razor.cs`. Rename, Delete,
  Copy, Cut, Paste and drag and drop did nothing on it; now they take the nested files along. Delete
  names them in its question, and a name that is taken leaves the whole group where it is. Renaming
  renames the nested files of a `.razor` file only; other parents, such as `appsettings.json`, are
  renamed alone.
- **Renaming saves the usages it changes.** Renaming a component or a type left them unsaved, also in
  files that were not open. Files with unsaved changes of your own stay unsaved, and with
  `files.refactoring.autoSave` off nothing is saved.
- **Debugging works again on older Linux systems** such as Debian 12, Ubuntu 22.04 and the .NET 8
  SDK container images. The bundled netcoredbg needs a newer glibc than they have, so the debug
  session ended right after it started; there the extension now downloads the previous netcoredbg
  release.
- **A debugger that cannot start says why.** An error message shows the reason, instead of the
  session ending silently.
- **Deleting a project no longer deletes other projects with it.** Delete moved the project's whole
  folder to the trash, even when it also held other projects, the solution or the Git repository. In
  such a folder only the project file is now moved to the trash, and the dialog names what else is
  there. The dialog for a plain folder names the projects, solutions and repositories in it too, and no
  longer claims that the deletion cannot be undone.
- **Projects no longer disappear from a `.slnx`.**
  - Dragging a solution folder into another one hid its projects from `dotnet`. Files written that way
    are still read, and corrected on the next solution folder change.
  - Moving a project into a nested solution folder works, and so does renaming or deleting such a
    folder. Subfolders follow, and folders with the same name in different places are not mixed up.
  - Folders written on one line keep their content when they change.
- **A `.slnx` stays valid.** Removing, deleting or moving a project keeps or removes its settings, such
  as `<Build />`, completely. Build dependencies of other projects follow when a project is renamed and
  go when it is removed. A solution folder name that is already taken shows an error. Names with `&`
  work, and projects in XML comments are no longer shown.
- **Renaming a project keeps the references to it.** The `<ProjectReference>` paths in the solution's
  other projects are updated; before, they no longer built. A name that is already taken is refused
  before anything changes, and a rename that fails is undone completely. If the project's folder also
  holds something else, such as another project, only the project file is renamed.
- **Changing a launch profile changes nothing else.** A `launchSettings.json` with comments was
  replaced by a new file with only the new profile. Its profiles are now read, and a file that cannot
  be changed without losing something stays as it is, with a message that opens it. Values such as
  `"launchBrowser": false` in other profiles are kept.
- **New items use the project's `<RootNamespace>`**, followed by the folder names, also with Quick Add.
- **Solution, project and launch settings files keep their byte order mark**, and a `.sln` its
  indentation.
- **The launch profile picker comes back** after a profile was added, edited, duplicated or deleted.

## [0.19.0] - 2026-12-22

### Changed

- **The extension now needs VS Code 1.98 or newer** (was 1.91, July 2024). On 1.91 to 1.97 a doc
  comment typed with `///` and Enter between `{}` were indented twice, because those versions
  re-indent what the language server already indented. Older VS Code keeps the previous version
  of the extension.

- **A failed build opens the new Error List** instead of VS Code's Problems panel, as Visual Studio
  does; the build's entries still show in Problems too.

- **Documentation rewritten.** A short README with new screenshots, a `docs/` overview with Getting
  started, Solution Explorer and Roadmap pages, and a command and settings reference checked against
  the extension. Screenshots are made by `npm run screenshots`.

- **Quicker in large repositories.** With tens of thousands of errors and warnings, typing no longer
  stalls IntelliSense for a few tenths of a second per keystroke: the Solution Explorer's problem
  markers are counted per file, and the Error List rebuilds only the files that changed and does
  nothing while it is hidden. The search for solution files runs once instead of on every refresh
  of the tree, for example the many during a build.

### Added

- **A walkthrough to get started.** VS Code's Welcome page now has **Get started with C# Solution
  Explorer**, six steps with a button and a picture each: open the solution, IntelliSense, F5,
  tests, NuGet, and the Error List with Options. It opens after the install and is offered in
  folders with a solution or project.

- **Projects restored on another machine are found and restored.** When a dev container and its
  host share one folder, or a folder is copied to another machine, a project's
  `obj/project.assets.json` names a NuGet package folder that does not exist here. The language
  server then loads none of those projects, and only open files get errors. After loading, the
  extension now finds such projects, names them in the log and asks, until answered, whether to
  restore them (or always does, with the new
  `csharpSolutionExplorer.languageServer.restoreForeignProjects` setting). See
  [Projects restored elsewhere](docs/language-server.md#projects-restored-elsewhere).

- **Per-environment build folders are understood.** A repository that builds into `obj.<suffix>`
  and `bin.<suffix>` (for example `obj.devcontainer` in a dev container, so it does not overwrite
  what the host restored) no longer shows those folders in the tree, no longer counts them as
  changes for searches, watchers and the F5 up-to-date check, and the Dependencies node, NuGet
  manager, coverage setup and restore check read the `project.assets.json` that fits this machine.

- **The language server's own messages show as notifications**, such as "There were problems
  loading project X. See log for details."; they were dropped silently before.

- **Suggestions show as hints, as in Visual Studio.** Diagnostics of severity Information, such as
  CA1822 (member can be static) or IDE0059 (unnecessary assignment), now show as faint dots instead
  of a blue squiggle and stay out of the Problems panel, as Microsoft's C# extension does by
  default. The new `csharpSolutionExplorer.languageServer.reportInformationAsHint` setting turns
  this off.

- **Problem markers on projects, solution folders and the solution**, as in Visual Studio's
  Solution Explorer: a node with errors below it turns red, with only warnings yellow, with a dot
  and the count in its tooltip, also while it is collapsed. Files and folders already had VS Code's
  own markers; the projects, solution folders and the solution had none. VS Code's
  `problems.decorations.enabled` turns them off with the rest. A file with nested files below it
  (`Index.razor` over `Index.razor.cs`) is marked with their problems too. The idea came from comparing with
  [Shinobi .NET Studio](https://github.com/hempe/vscode-dot-studio) by hempe; no code was taken from it.

- **Error List**, as in Visual Studio: a tab in the panel next to Problems, Output and Terminal
  with errors, warnings and messages as a table (Code linked to its help page, Description,
  Project, File, Line; Category, Path, Column and Tool on request). Visual Studio's scope (Entire
  Solution, Open Documents, Current Project, Current Document, Changed Documents) and source
  (Build + IntelliSense, Build Only, IntelliSense Only), severity toggles with counts, search,
  sorting by several columns (Shift+click), grouping (by Severity, Code, Project, File, Category or
  Tool), column filters, columns to show or hide and resizable columns. Ctrl+Shift+F12 goes to the
  next entry. A right-click on a row offers Go To Location, Quick Fix…, Copy, Show Error Help,
  Suppress (In Source, In Suppression File) and Set Severity. It stays quick in a large repository:
  with 50,000 entries, sorting, filtering, searching and grouping take well under a tenth of a
  second, as only the rows on screen are drawn.
  Messages include the infos and hints VS Code's Problems panel leaves out. See
  [Error List](docs/error-list.md). The idea came from comparing with
  [Shinobi .NET Studio](https://github.com/hempe/vscode-dot-studio) by hempe; no code was taken from it.

- **A note when a folder path holds `#` or `;`.** A .NET bug cuts such paths off for analyzers, so
  rules such as IDE0130 (namespace does not match folder structure) stay silent there, also in
  `dotnet build` and Visual Studio. The **C# Language Server** output channel now says so once,
  with a link to the .NET issue.

### Fixed

- **A debug session no longer ends before the program's last output arrived.** When the debugger
  quit right after a short program, the session could end while its last lines and exit code were
  still on the way, so the Debug Console missed them. Seen once on Windows.

- The description of `csharpSolutionExplorer.languageServer.diagnosticsScope` named `openFiles` as
  the default; the default is `fullSolution`.

- **The Test Run dashboard no longer looks busy after the run.** Its headline kept saying
  "Running 4 projects" and the dimmed Cancel run button still looked like the main action. Once the
  run has ended, the headline names only what ran ("4 projects") and Cancel run is gone.

## [0.18.0] - 2026-12-20

### Added

- **One active solution, as in Visual Studio.** The Solution Explorer, the language server, Build
  Solution and the NuGet manager now all work on the same solution. With one solution in the folder
  it opens right away; with several, the Solution Explorer shows a start page with **Open
  Solution…** until you choose one. The choice is remembered per workspace, also in a dev container
  that mounts the folder elsewhere, and **Switch Solution…** in the view's title bar changes it.
  The new `csharpSolutionExplorer.solution` setting names a repository's default for a fresh clone
  or a rebuilt dev container.

- **Typing `///` above a member writes the doc comment for it**, as in Visual Studio: `<summary>`
  plus a `<param>` per parameter and `<returns>`, with the cursor in the summary. Enter inside a
  `///` comment continues it on the next line, and Enter between `{}` puts the closing brace on its
  own line, indented with the file's tab size.

- **Hovers colour the C# declaration**, e.g. `bool Example.Compare(int value, string name)`, like
  Microsoft's C# extension: the extension now tells the language server it understands Roslyn's
  declaration marker.

### Changed

- **The bundled C# language server is now Roslyn `5.15.0-1.26615.14`** (was `5.12.0-1.26452.1`),
  the build Microsoft's C# extension ships since 2026-12-16. It brings two months of Roslyn fixes,
  e.g. Find References in files with malformed conversion operators. The old server is removed
  from the download cache on the next start.

- The tree shows only the active solution instead of every solution found, and Build Solution and
  the NuGet manager no longer ask which solution each time.
- The Test Explorer, the startup project and debug pickers, Properties, New File and Add Project
  Reference offer only the projects of the active solution (and of workspace folders without any
  solution), as in Visual Studio; a project in no solution is no longer listed while one is active.
- Every solution keeps its own startup project: switching solutions brings that solution's startup
  project back. The startup project chosen before this release goes to the first solution opened.
- `csharpSolutionExplorer.languageServer.solutionPath` is deprecated in favour of
  `csharpSolutionExplorer.solution`; it is still read while the new setting is empty.

- **Solutions and projects that git ignores are left out.** A repository with git worktrees under
  `.claude/worktrees` or old copies under an ignored `artifacts` folder showed each copy as a
  solution of its own in the tree, and the Test Explorer, the NuGet manager, the language server's
  solution pick and Add Project Reference saw them too. Git decides (`git check-ignore`), so
  `.gitignore` at any depth, `.git/info/exclude` and global excludes count as for `git status`; a
  tracked file is never hidden, and without git or outside a repository nothing changes. Turn it off
  with `csharpSolutionExplorer.solutionDiscovery.respectGitIgnore`.

### Fixed

- **Completions that change more than the typed word are applied.** Picking an `override`
  (or another completion) that also adds a `using` or moves the cursor failed with "command
  'roslyn.client.completionComplexEdit' not found" and inserted nothing. It is now applied in full.

- **The Problems panel no longer stops filling up partway through a large solution.** With
  full-solution diagnostics, a project using a source generator such as `[GeneratedRegex]` made
  every request for the remaining diagnostics fail after the first minute, and after six failures
  the language client stopped asking: on a 167-project repository only the shared libraries ever
  showed up (211 files instead of 1044), products and tests not at all. The addresses of generated
  documents now reach the language server the way it sent them, which also makes Go to Definition
  into generated code open it.

- Test runs on Microsoft.Testing.Platform no longer leave an unhandled `ERR_STREAM_DESTROYED` error
  in the extension host log after every session. The test host was told to exit twice, the second
  time over a connection it had already closed; it is now told once. Test results were never
  affected.

## [0.17.0] - 2026-12-19

### Added

- **Renaming a file renames its type.** Renaming `OrderService.cs` to `OrderManager.cs` offers to
  rename `class OrderService` and every reference to it through the C# language server, like
  Visual Studio. Renamed files now stay open in their editors.
- **Visual Studio keyboard shortcuts.** F2 renames and Delete deletes the selected tree node,
  Ctrl+; jumps into the file filter, Ctrl+Shift+B builds the solution (VS Code's Run Build Task when
  there is none).
- **Quick Add (Shift+F2).** One input such as `Services/Orders/OrderService.cs` creates the missing
  folders and the file from the class, interface or component template — like Visual Studio's Add
  New File.
- **Build errors in the Problems panel.** Build, Rebuild and Test from the tree, F5 and test runs put
  their errors and warnings into the Problems panel, like Visual Studio's Error List; a failed build
  opens it. A problem the language server already reports is not listed a second time. The tree's build commands now run in a terminal the extension drives (Ctrl+C stops
  them). Turn it off with `csharpSolutionExplorer.build.showProblems`.
- **Run & Search bar** above the Solution Explorer: ▶ start, startup project and build
  configuration in the first row; a file filter that narrows the whole solution to matching file
  names, plus Show Current File and Track Active Item, in the second. The solution is walked once
  per search and filtered in memory while typing; `bin/`/`obj/` churn during a build does not
  re-walk it. The filtered tree arrives expanded in a single render (up to 300 matches) and the
  normal tree keeps its own expansion. The tree also gets VS Code's **Collapse All** button. Adopted from the community fork
  by Andrea Bruno (webview and search), with the indexed search added here.
- **Startup project and favorites in the Run & Search bar.** The bar's startup project is now a
  dropdown that switches it directly, with favorite projects (kept per workspace) on top and
  **Choose project…** for the full picker. A star button next to it adds or removes the current
  startup project from the favorites.
- **Launch profile row in the Run & Search bar.** A dropdown for the startup project's launch
  profile (Default, No launch profile, the file's profiles, Edit profiles…) fills the space VS Code
  reserves for the view anyway, so the whole "what starts, and how" choice sits in one place.
- **Build configuration picker.** A status bar item left of the startup project shows the active
  configuration (`Debug` by default) and switches it, like Visual Studio's toolbar dropdown:
  `Debug`, `Release` and any `<Configurations>` the startup project declares. The choice is kept per
  workspace and passed as `-c` to debug starts and to Build, Rebuild, Run, Test and Clean. Adopted
  from the community fork by Andrea Bruno, with a status bar item instead of its webview toolbar.
- **F5 skips the build when nothing changed.** A fast up-to-date check, like Visual Studio's,
  compares the input files of the startup project and everything it references with what the last
  successful build saw before calling `dotnet build`; when none changed, appeared or disappeared,
  debugging starts at once instead of waiting for MSBuild to confirm there is nothing to do. Logs and
  other runtime data an app writes into its own folder are not inputs, so they do not force a build. It builds as usual whenever it
  cannot be sure — first start in a window, inputs outside the project folders or built from MSBuild
  properties, missing output — and the **C# Debugger** output channel says why on every start. Off
  switch: `csharpSolutionExplorer.debug.skipBuildWhenUpToDate`. See
  [docs/debugging.md](docs/debugging.md#skipping-the-build-when-nothing-changed).
- **Copy Path** in the Solution Explorer context menu (solution, project, folder, file) puts the
  item's absolute path on the clipboard. Adopted from the community fork by Andrea Bruno.
- **The extension is now the default formatter for C# and Razor.** `contributes.configurationDefaults`
  points `[csharp]` and `[aspnetcorerazor]` at this extension, so `editor.defaultFormatter` no longer
  has to name `ms-dotnettools.csharp`. C# formatting comes from Roslyn directly; Razor formatting is
  newly implemented — the server delegates the HTML half back to the client and formats nothing at
  all when that goes unanswered, which is why `.razor` files were never formatted before. See
  [docs/razor-formatting.md](docs/razor-formatting.md). **Note:** contributed defaults lose to your
  own settings, so an existing `[csharp]` block keeps naming whatever it names until you delete the
  `editor.defaultFormatter` key.
- `editor.formatOnType` now defaults to `true` for `[aspnetcorerazor]`. This is a behaviour change for
  existing users who had not set it; the Razor server registers on-type triggers (`}`, `;`, newline,
  `{`) specifically for this. Set it back to `false` in your settings if you would rather not have it.
- While the language server is not running, a placeholder formatter stands in and explains why
  formatting is unavailable — most often that the Microsoft C# extension is installed, which makes
  the bundled server stand down on purpose.
- **Hide unwanted solutions.** The new `csharpSolutionExplorer.solutionDiscovery.exclude` setting takes
  globs (e.g. `artifacts/**`, `**/.claude/worktrees/**`) for folders and files to skip when the
  extension looks for solutions and projects. It applies to the Solution Explorer tree, the language
  server's solution pick, the Test Explorer, the NuGet manager and the .NET SDK check, and the tree
  refreshes as soon as it changes.
- **Set as Startup Project** on a class library now warns that it cannot be started, with **Set
  Anyway** for projects whose `OutputType` comes from a `Directory.Build.props`. Idea from the
  community fork by Andrea Bruno, which refuses outright.

### Changed

- **Releases go through a pull request.** `npm run release:prepare` derives the next version from
  the unreleased CHANGELOG entries and prepares it on a branch; merging that pull request makes the
  Release workflow tag the version, create the GitHub release with the CHANGELOG section as its
  notes, and publish to the VS Marketplace (new: automatic, through trusted publishing without a
  token) and Open VSX. This replaces `npm run release:tag`.
- `@types/vscode` is pinned to 1.91.0, the oldest editor the extension supports (`engines.vscode`).
  The lockfile had drifted to 1.125, which would have let code compile against editor APIs that
  VSCodium, Cursor and other Open VSX editors on an older base do not have. Dependabot no longer
  proposes updates for it; it moves together with `engines.vscode`.
- The bundled C# language server moves from Roslyn `5.10.0-1.26359.5` to `5.12.0-1.26452.1`, the
  build the stable Microsoft C# extension (2.160.x) ships. It is downloaded once on first start after
  the update; set `csharpSolutionExplorer.languageServer.version` to the old value to stay on it.
- **Ctrl+F5 now follows `csharpSolutionExplorer.debug.f5Console`** instead of always opening an
  external OS terminal, and VS Code keeps a session for the running program so the Stop and Restart
  toolbar applies to it. `internalConsole` has no terminal to spawn into, so Ctrl+F5 treats it as
  `externalTerminal`. Setting `f5Console` to `integratedTerminal` is what makes Ctrl+F5 usable where
  no OS terminal can be opened, a dev container being the obvious case. **Run in External Terminal**
  (project context menu) still runs the program with nothing attached.

### Fixed

- Running several test projects at once in the Test Explorer (Run All, or a selection across
  projects) no longer fails with "used by another process" build errors (CS2012, MSB3883,
  MSB4018). The projects used to build at the same time, and the projects they share collided in
  their `obj/` folders. Builds of the extension now run one after another (the test runs themselves
  stay parallel), which also covers pressing F5 during a test run; a waiting build says so in its
  progress notification. Classic VSTest projects are built the same way first and then run with
  `dotnet test --no-build`.
- **`files.exclude` was ignored when looking for solutions.** Discovery passed its own fixed exclude
  list to VS Code's file search, which switches off `files.exclude`; enabled entries are now honoured
  alongside the built-in `bin`/`obj`/`node_modules`/`.git`/`.vs` defaults.
- **A project no longer shows twice in the tree** in a multi-root workspace where one folder holds a
  solution and another folder is the directory of a project that solution already contains: such a
  project used to appear nested in its solution and again as a root of its own. A project already
  shown under a solution is now never repeated as a separate root. (Taken from the
  [Andrea-Bruno/vs-solution-explorer](https://github.com/Andrea-Bruno/vs-solution-explorer) fork.)
- **The Options panel opens again.** In 0.16.0 it failed with "Cannot destructure property
  'renderNav' of 'window.CseOptionsNav'" because it loaded its navigation script from a path that
  does not exist ([#57](https://github.com/Jomblebee/csharp-solution-explorer/issues/57)).
- **Debugging in the integrated terminal no longer leaves a terminal behind on every start.** With
  `csharpSolutionExplorer.debug.f5Console` set to `integratedTerminal`, every F5/Ctrl+F5 opened
  another `C#: <Project>` terminal that nothing ever closed. The terminal for a project is now reused
  once its session ends — the way VS Code's own debug terminals work — so the previous run's output
  stays readable above the new one instead of accumulating terminals to close by hand. Two projects
  still get one terminal each, and so do two sessions running at the same time. The integrated
  terminal also no longer waits for Enter after the program exits: that pause only exists to stop an
  external OS *window* from vanishing with its output, and it kept the terminal occupied. The
  external terminal is unchanged.
- **Restart now works when debugging in a terminal.** Pressing Restart on a session started by
  **Debug Startup Project in External Terminal**, or by F5/Ctrl+F5 with `debug.f5Console` set to a
  terminal, failed with *"Attaching the debugger did not finish … (Failed command
  'configurationDone' : 0x80070057)"*. Restart does not re-run the command that spawned the program:
  VS Code terminates the session and starts a new one from the same configuration, which still named
  the process id it had just killed — so the debugger attached to a dead process. A restart now
  respawns the program (build, terminal, fresh process id) instead of re-attaching, reusing the same
  terminal.

### Security

- The build and release workflows pin every GitHub Action to a commit SHA, leave no git token in
  their checkouts, and publish to Open VSX with a locked `ovsx` instead of the latest one npm
  serves at release time.
- The NuGet Package Manager no longer inserts a package README as HTML. The extension sends the
  README as parsed blocks and the panel builds every element itself, with all README text inserted
  as plain text; link and image addresses must be http(s). READMEs look the same as before, linked
  badges included. Resolves the CodeQL `js/xss` alert on the README view.
- The build and packaging tools move to patched releases, so `npm audit` reports no
  vulnerabilities for the repository at all. `@vscode/vsce` 4 (packaging) drops `glob` and `cheerio`
  and with them the vulnerable `glob` 13 and `css-what` 6; its `minimatch` is pinned to the
  project's 11.0.19 through an npm override. `typescript-eslint` 8.76 and `eslint` 10.17 bring
  `minimatch` 11 and `cross-spawn` 7.1. None of these ship in the extension; the packaged VSIX
  contains the same files as before.
- The language client moves to `vscode-languageclient` 12 and `vscode-jsonrpc` 10, so the extension
  no longer ships `minimatch` 10.2.6 (denial of service via crafted glob patterns) inside the client
  and picks up `semver` 7.8.6 (regular expression denial of service in range parsing). The client
  and the Test Explorer's Microsoft.Testing.Platform runner now share one `vscode-jsonrpc`. The
  protocol is unchanged; the new client also fixes start and shutdown races when the language
  server exits early.
- Dependencies refreshed to patched releases. In the shipped extension this moves `minimatch` to
  11.0.19 (denial of service via crafted glob patterns, which a `.csproj` can supply, and a
  cache-key bypass in its shared matcher cache) and `brace-expansion` to 5.0.13; the build and test
  tooling picks up fixes for `undici`, `qs`, `js-yaml`, `fast-uri`, `markdown-it` and others.

## [0.16.0] - 2026-08-08

### Added

- **Test Run Dashboard**: starting a run from the Testing view opens a **Test Run** editor tab showing
  that run live — one stacked progress bar across all projects, the passed/failed/skipped counts, the
  elapsed time and an estimate of how much is left, over a per-project list, the failures (with a jump
  to the failing test's source), the slowest tests of the run and a filterable activity feed. **Cancel
  run**, **Re-run failed** and **Re-run all** go through the same run profile the Testing view uses,
  and closing the tab does not cancel anything: reopening it mid-run
  (**C# Solution Explorer: Show Test Run Dashboard**) catches up to the current state. The time
  estimate extrapolates from the pace since the first result during a first run, and from a per-test
  duration cache — written to workspace state at the end of every run — from the second run on, so a
  known suite shows a usable number within the first second; when neither basis holds it says
  `estimating…` rather than inventing one. Classic VSTest projects cannot report progress before they
  finish, so their row shows an indeterminate bar with the host's latest output line as a heartbeat
  and the headline total reads `≥ N` while one is running.
  `csharpSolutionExplorer.testExplorer.dashboard` chooses `onRun` (default), `onFailure` or `off`.

### Fixed

- **A crashing C# language server stayed dead for the rest of the session.** An unhandled exception in
  a Roslyn request handler aborts the server process (`Server process exited with signal SIGABRT`);
  the LSP client then logged `Connection to server got closed. Server will not be restarted.` and the
  window was left without IntelliSense or diagnostics until the user restarted the server by hand. The
  extension now watches for the server dying on its own and brings the session back up itself —
  including the `solution/open` handshake, which the LSP client's own reconnect skips, so the server
  would otherwise return with nothing loaded. Recovery is capped at four restarts inside three minutes
  with a growing backoff (1 s → 3 s → 10 s → 30 s); past that the server stays down with a **Restart**
  / **Show Logs** notification instead of looping. Deliberate stops, restarts and startup failures are
  not counted as crashes, and an explicit **Restart Server** clears the history.

- **MSBuild worker nodes piled up until they held tens of gigabytes of RAM.** Every build, test run
  and property evaluation starts up to one MSBuild node per CPU core, and with the SDK's default node
  reuse those nodes outlive the command that started them (150-250 MB each), re-parented away from
  the extension. Pools that the next build never reuses just accumulate — an afternoon of the
  edit/build/test loop on a 20-core machine could reach 150+ leftover `dotnet` processes. The
  extension now passes `MSBUILDDISABLENODEREUSE=1` to every `dotnet` process it starts: builds, test
  runs (VSTest and MTP), `-getProperty` evaluations, the terminals behind Build/Rebuild/Test/Run and
  the Roslyn language server. `csharpSolutionExplorer.build.reuseMsBuildNodes` restores the SDK
  default, and the new `csharpSolutionExplorer.build.maxCpuCount` caps how many projects a build
  compiles in parallel (`-m:N`). Nodes left over from before are cleared with
  `dotnet build-server shutdown` — see [Settings](docs/settings.md#msbuild-worker-nodes).

- **Clicking the language server's "Run Test" / "Debug Test" CodeLens failed** with
  `command 'dotnet.test.run' not found`: the Roslyn server points both lenses at that client command,
  which the extension never registered. It now runs the selected test in the server
  (`textDocument/runTests`), showing the stages and pass/fail counts in a cancellable progress
  notification and the log in a **C# Tests (Language Server)** output channel; **Debug Test** attaches
  the bundled debugger to the test host the server starts, loading the project's assembly so
  breakpoints in test methods bind. The [Test Explorer](docs/test-explorer.md) is unaffected — it
  keeps its own `dotnet test` / MTP runs.

- **Empty solution folders were missing from `.slnx` solutions, and a folder declared both explicitly
  and as a path prefix appeared twice.** A self-closing `<Folder Name="/Empty/" />` was skipped by the
  parser outright, so a folder holding no projects never reached the tree. And an explicit
  `<Folder Name="/tests/">` alongside a `<Folder Name="/tests/base/" />` produced two sibling `tests`
  nodes — the real one and the virtual one built from the path prefix — splitting the folder's
  contents across them. Self-closing folders now become nodes of their own, and folders sharing a name
  are merged into one node that keeps the explicit folder's identity.

## [0.15.0] - 2026-07-27

### Added

- **Project Properties panel**: **Properties** on a project node opens its `.csproj` properties, NuGet
  package metadata and `launchSettings.json` profiles as an editor tab, in the spirit of Visual Studio's
  project pages. Every property says where its value comes from — declared in this project, inherited
  from a `Directory.Build.props`, or the SDK's default — and an inherited value is never silently
  overwritten: it offers an explicit **Override here** instead. Writes replace only the text that has to
  change, so indentation, comments and line endings survive and a change is a one-line diff; when the
  project file is open in an editor the change goes through the editor, so unsaved work is not discarded
  and `Ctrl+Z` undoes it. Anything text editing cannot do safely — a property under a
  `Condition`, a multi-line or CDATA value — is refused with a link into the file rather than guessed at.
  See [Project Properties](docs/project-properties.md).
- **Options panel**: a new **Options...** entry in the view title bar opens this extension's settings
  as an editor tab, in the spirit of Visual Studio's Options dialog — grouped into cards with a left
  navigation, a **User** / **Workspace** scope switcher, a search box, a per-setting Reset, and a
  marker showing which settings you have changed. It is generated from the extension manifest, so it
  always lists exactly the contributed settings, and it updates live when a setting changes
  elsewhere. Settings with a fixed set of values open a dropdown that explains every value in place,
  the way VS Code's own Settings editor does, so picking one does not mean guessing what it means.
  Setting a value back to what it would be anyway removes the entry instead of pinning it, so the
  changed marker and Reset clear themselves without a second click.
  VS Code's built-in Settings editor stays available behind the gear icon and behind the
  panel's own toolbar links, for the things the panel does not cover (workspace-folder scope,
  per-language overrides, Settings Sync).

### Changed

- **The view's toolbar moved up into the sidebar title.** Refresh, Manage NuGet Packages, Options and
  Settings now sit in the **C# Solution Explorer** title bar itself rather than in a second row below
  it, so they are reachable without hunting for the tree's own header. VS Code only does this for a
  container holding a single view, so the **C# Language Server** status view moved to the bottom of the
  built-in File Explorer (still collapsed by default, same actions, same view). Nothing else changed
  about it.
- **VS Code 1.91 is now the minimum** (was 1.88). The bundled language client moved to
  `vscode-languageclient` 10, which requires it. The "C# Language Server" output channel is now a
  log channel, so its entries carry a timestamp and a level and can be filtered with VS Code's own
  log-level picker.

### Fixed

- **Test Explorer errors while the window closes**: saving a `.cs` file or touching a project file
  in the last moments before the extension shut down could raise an error from the Testing view.
  The Test Explorer collapses watcher bursts into one delayed refresh, and that delayed call was
  still armed after its watchers had been disposed, so it ran against a controller that no longer
  existed. Pending refreshes are now cancelled on shutdown.

## [0.14.0] – 2026-07-25

### Added

- **Test Explorer**: C# test projects now appear in VS Code's native **Testing** view. Run or debug
  a whole project, a class or a single test method — data-driven cases nest under their method — with
  per-test results, failure messages, clickable stack frames and play icons in the editor gutter.
  Two backends are picked per project: **Microsoft.Testing.Platform** projects (MSTest with
  `EnableMSTestRunner`, xUnit v3, TUnit) speak the platform's server protocol, so their tests are
  listed as soon as the project is expanded, a filtered run sends exactly the selected tests, and
  results stream in live — this is also the only path that works on the .NET 10 SDK. **Classic
  VSTest** projects run through `dotnet test --logger trx`, where methods appear after the first run
  because there is no server to query. `[TestCategory]`/`[Trait]` names become filterable tags, and
  a test's own `Console.WriteLine` output is attached to that test — including for passing ones.
- **Run with Coverage**: line coverage for both runners, highlighted per line in the editor
  (`Microsoft.Testing.Extensions.CodeCoverage` for MTP, `coverlet.collector` for VSTest). A project
  missing its coverage package is offered the right one — for MTP the version whose major matches
  the platform the test framework brought in, since a mismatched extension restores and builds and
  then throws at host startup. Files covered by several test projects are merged rather than
  overwritten.
- **Curated run output**: the Test Results panel shows a header, build diagnostics, failures and a
  final count instead of the whole `dotnet test` transcript; the full unfiltered host log stays in
  the **C# Tests** output channel. `csharpSolutionExplorer.testExplorer.outputVerbosity`
  (`summary` / `normal` / `full`) picks the level; debug runs are always `full`, because the
  debugger attaches by reading the host's own output.
- Cancelling a run now kills the whole process tree, not just the launcher — `dotnet test` and the
  MTP server both spawn a separate test host that a plain `kill` left running.

### Changed

- **`engines.vscode` raised to `^1.88.0`** (from `^1.85.0`): the Test Explorer's coverage API is
  only available there. Editors older than 1.88 can no longer install this version.
- `THIRD_PARTY_NOTICES.md` now carries the full licence text and copyright notice of every bundled
  npm dependency, as MIT, ISC and Blue Oak require of a redistributed copy. Earlier releases named
  only three of them and listed `minimatch` under the wrong licence. The notices are generated from
  the dependency tree and verified on CI, so they cannot drift again.

## [0.13.0] – 2026-07-21

### Added

- **C# debugging (F5)**: the extension now brings its own debugger, so breakpoints, stepping, the
  call stack and locals work without any Microsoft-proprietary extension. It uses
  **[netcoredbg](https://github.com/Samsung/netcoredbg)** (Samsung, MIT), which speaks the Debug
  Adapter Protocol directly; the ~3.4 MB adapter is downloaded on the **first debug session** (not
  at startup) and cached. Microsoft's `vsdbg` is deliberately not used — its licence restricts it
  to Microsoft products.
- **F5 works with no `launch.json`**: pressing F5 builds the startup project, applies its selected
  `launchSettings.json` profile (environment variables, `applicationUrl`, arguments) and starts
  debugging. Which assembly to launch comes from MSBuild, so the debugger and **Run Project** always
  agree — including projects that relocate their output via `Directory.Build.props` or
  `UseArtifactsOutput`. Multi-targeted projects ask which framework to debug.
- **F5 starts the startup project directly** — no `launch.json`, no debugger picker. **Ctrl+F5**
  (**Cmd+F5** on macOS) runs it without debugging, in an external terminal with a real console.
  Because VS Code has no API for "one extension owns F5", the extension contributes its own `F5`
  keybinding and only claims it when nothing else has a stake: the Microsoft C# extension is not
  installed and `offerConfigurations` is not `never`. F5 keeps the extension's own startup project
  even when the workspace has its own `launch.json` — turn off
  `csharpSolutionExplorer.debug.ignoreLaunchJson` to make `launch.json` the escape hatch again.
  `csharpSolutionExplorer.debug.handleF5` disables the takeover entirely, handing F5 straight back
  to VS Code. If no startup project is set yet and the workspace has more than one project, you are
  asked once and the choice is remembered.
- **Live build progress**: the "Building…" notification now tracks real progress — restore, then
  compiling, then a per-project counter for multi-project graphs — instead of sitting on an
  indeterminate spinner, by parsing `dotnet build`'s own output as it streams.
- **Debug and run buttons in the editor title bar**: the same actions sit as icons to the right
  of the tabs, so they are reachable with the mouse and keep working even once a `launch.json`
  exists. Hide any of them with a right-click on the title bar, VS Code's own way of managing editor
  actions.
- **Debug Startup Project in External Terminal**: netcoredbg has no way to show a *debugged*
  program's real console output — everything it launches gets funneled into the Debug Console,
  breaking interactive input (`Console.ReadLine()`) and anything that depends on a real terminal.
  This command builds the startup project, spawns it in a real OS terminal (the same mechanism as
  Ctrl+F5), and has netcoredbg attach to that process instead of launching it directly. Available
  from the editor title bar, the view toolbar, and the Command Palette.
  `csharpSolutionExplorer.debug.f5Console` (`internalConsole`/`externalTerminal`) routes plain F5
  through the same flow instead of only offering it as a separate command. Since attaching happens
  once the process has already started, a breakpoint on the first line of `Main()` can be missed —
  `csharpSolutionExplorer.debug.externalTerminalAttachDelayMs` biases (does not guarantee) catching
  it by delaying the program's start.
- **Readable thread names in the call stack**: netcoredbg only reports a thread's managed
  `Thread.Name`, and the runtime's own threads have none — so the call stack was a column of
  `<No name>`. The thread ids it reports are OS thread ids, so on Linux the names are recovered from
  `/proc/<tid>/comm` and shown as `.NET Finalizer (234574)`, `.NET TP Worker (234591)`,
  `Kestrel Timer (234596)`. The id is appended because a process has several identically named
  threadpool workers. Threads you named yourself keep that name. The kernel truncates names at 15
  characters, hence `.NET Tiered Com`. macOS and Windows have no equivalent to `/proc`, so every
  thread but the main one is labelled `Thread <id>` there — unique, just not descriptive. Reading
  the names natively (`GetThreadDescription`, `proc_pidinfo`) would mean a native dependency and
  per-platform builds, which is not worth it for a label.
- **Set as Default Debugger** writes a `launch.json` with this debugger first — useful when another
  C# debug extension is installed and F5 is therefore not taken over.
  `csharpSolutionExplorer.debug.offerConfigurations` controls whether these configurations appear in
  the F5 picker at all, and `csharpSolutionExplorer.debug.enabled` turns the debugger off entirely.

  **Known limits of netcoredbg** (it is not on par with the proprietary `vsdbg`): expression
  evaluation is weak — simple locals and arithmetic work, but property access such as
  `text.Length`, calling a lambda, and LINQ queries fail in the watch window; hovering a variable
  while stopped shows no value; there are no logpoints or hit-count breakpoints; collections show
  their internal fields rather than a friendly element view; and async call stacks show raw
  state-machine frames. There is no Just My Code, Hot Reload, Source Link or dump debugging.
  Breakpoints (including conditional ones), stepping, the call stack and the locals view are solid.
  Verified against .NET 10 on macOS arm64, for console and ASP.NET Core apps. Published netcoredbg
  builds exist for macOS arm64, Linux x64/arm64 and Windows x64; on other platforms (Intel macOS,
  Windows on ARM, Alpine) point `csharpSolutionExplorer.debug.debuggerPath` at a locally built one.

- **Launch profiles**: the extension now reads a project's `Properties/launchSettings.json` — the
  same profiles Visual Studio shows in its run dropdown. **Select Launch Profile…** (project
  context menu, the status bar, or the Command Palette) picks the profile a project runs with, and
  **Run Project** passes it through as `dotnet run --launch-profile`, so the profile's environment
  variables and `applicationUrl` apply. "Run without a launch profile" and "Use the default
  profile" are offered too. Profiles whose `commandName` is not `Project` (e.g. `IISExpress`) are
  listed but cannot be selected — they need Windows-only tooling. Requires .NET SDK 6 or newer for
  the `--launch-profile` option.
- **Startup project**: **Set as Startup Project** on a project marks it with a green play icon and
  a `startup` label in the tree. The choice is remembered per workspace. **Clear Startup Project**
  (Command Palette) removes it.
- **Two status bar items**, like the Visual Studio toolbar: the left one shows the startup project,
  the right one its launch profile, and each opens its own picker on a single click — no
  intermediate menu. Clicking the profile item without a startup project asks for the project
  first, then goes straight on to the profile. The profile list is exactly what the project's
  `Properties/launchSettings.json` contains. Whether the browser opens is decided by that profile's
  own `launchBrowser` field alone; there is no separate toggle to keep in sync.

### Fixed

- **Run Project on multi-targeted projects**: `dotnet run` refuses to choose when a project sets
  `<TargetFrameworks>`, so the run command now asks which framework to use and passes
  `--framework`. Single-target projects are unaffected.

## [0.12.0] – 2026-07-18

### Added

- **NuGet Package Manager**: a full editor-area panel in the spirit of Visual Studio's "Manage
  Packages for Solution", opened from the view's toolbar, from a solution/project/Dependencies
  context menu, or from the Command Palette (**Manage NuGet Packages…**). It has **Browse**,
  **Installed**, **Updates** and **Consolidate** tabs over a solution-wide project checklist, so a
  package can be installed, updated or removed across several projects in one action. The detail
  pane shows the package's metadata, dependencies per target framework, its rendered README, and
  badges for deprecated versions and security advisories. Everything runs against the public,
  unauthenticated nuget.org v3 API and the `dotnet` CLI — no proprietary dependency.
- **Consolidate tab**: lists packages that sit at different versions across the solution and
  settles them on a version you pick. Unlike an update this may move a project *down* onto the
  chosen version, which is the point of consolidating.
- **Central Package Management is recognised**: when a project's versions come from a
  `Directory.Packages.props`, the manager reads its `<PackageVersion>` entries (so the package list
  is populated even before the first restore) and refuses to write, explaining that the props file
  is the place to edit. Detection follows MSBuild and resolves the props file from each *project*
  directory upwards, so projects outside the solution folder are handled correctly.

## [0.11.1] – 2026-07-17

### Fixed

- **Duplicate Razor language features**: in `.razor` / `.cshtml` files every "N references" CodeLens
  and every hover appeared twice. The Roslyn server already registers the Razor document
  capabilities dynamically when cohosting, so also listing `aspnetcorerazor` in the client's static
  document selector registered a second set of providers. The selector is now C#-only (matching
  `dotnet/vscode-csharp`), and each feature runs once again.

## [0.11.0] – 2026-07-17

### Added

- **Bundled C# language server (Roslyn)**: the extension can now provide C# language features —
  IntelliSense, diagnostics, hover, go-to-definition — on its own, without the Microsoft C#
  extension. The server (the open-source `roslyn-language-server` package, MIT) is downloaded on
  first use from Microsoft's public Azure feed and cached per version, so the extension stays a
  single cross-platform VSIX. Enabled by default, but it automatically stays off when the Microsoft
  C# extension (`ms-dotnettools.csharp`) is installed. Configure it under
  `csharpSolutionExplorer.languageServer.*` (enable, pinned version, local server path, log level).
  Requires a .NET 10 runtime (the `dotnet` SDK already needed for Build/Run/Test provides one).
- **Dedicated "C# Language Server" view**: a new Activity Bar entry shows the server's live status
  (downloading / starting / running / failed), version, platform, the loaded solution or projects,
  and the current activity, with actions to restart the server, show its logs, open the cache
  folder, and clear the cache. Superseded server versions are also pruned automatically on start, so
  the cache doesn't grow across version bumps.
- **C# syntax highlighting**: the extension now contributes the `csharp` language and a TextMate
  grammar, so `.cs` files get syntax highlighting even without the Microsoft C# extension.
- **Razor syntax highlighting and language mode**: the extension now contributes the
  `aspnetcorerazor` language and a TextMate grammar (vendored MIT from `dotnet/vscode-csharp`), so
  `.razor` and `.cshtml` files get syntax highlighting and a dedicated **ASP.NET Razor** language
  mode (comment toggling, bracket matching) — without the Microsoft C# extension and on Open VSX.
- **Razor IntelliSense**: `.razor` / `.cshtml` files now get hover, completion, semantic
  highlighting, and diagnostics, by cohosting the Razor language service inside the same Roslyn
  process — no second server and nothing extra to download. On by default; toggle with the new
  `csharpSolutionExplorer.languageServer.razor.enabled` setting. An older pinned server falls back to
  syntax highlighting only. Razor **debugging** remains out of scope.

### Changed

- The extension is no longer positioned as a purely "lightweight" Solution Explorer: it can now host
  its own C# language server. Language features remain **optional and off when the Microsoft C#
  extension is present**.

## [0.10.0] – 2026-07-03

### Added

- **.NET SDK check on startup**: when a workspace is opened, the extension now verifies that an SDK
  matching the solution's needs is installed and warns (with a link to the official .NET download
  page) if not. The requirement is derived from a `global.json` pin when present, otherwise from the
  projects' target frameworks — so it flags a missing SDK, an unavailable pinned version, or a
  solution targeting a newer .NET than any installed SDK. Build/Run/Test require the SDK, so this
  replaces the previous raw `command not found` in the terminal with an actionable hint.

## [0.9.1] – 2026-07-03

### Fixed

- **Reveal in Finder / File Explorer** now works on file-nesting parent nodes (e.g. a `.razor`
  with companions), which previously did nothing because the nested-parent node was not
  recognized.
- **Auto-sync** no longer auto-expands a file-nesting parent when it becomes the active editor.
  Opening a parent file now just selects it (kept collapsed); opening a nested child still
  expands its parent so the child stays visible.

## [0.9.0] – 2026-07-01

### Added

- **Auto-sync with the active editor**: the file of the active editor is now automatically
  selected (and its parents expanded) in the Solution Explorer tree — including files nested
  under a parent via file nesting. Toggle it with the new `csharpSolutionExplorer.autoReveal`
  setting (default: on).
- **Show in Solution Explorer**: right-click an editor tab (or use the Command Palette) to
  reveal the current file in the tree.
- **Copy / Cut / Paste**: files and folders can now be copied, cut, and pasted between folders
  and projects — via the context menu or `Ctrl/Cmd+C` / `X` / `V` while the view is focused.
  Copy resolves name collisions with a `… copy` suffix; cut reuses the existing move logic.
- **Open in Terminal**: right-click a solution, project, or folder to open an integrated
  terminal in that directory.
- **Reveal in Finder / File Explorer**: right-click a solution, project, folder, or file to
  open it in the OS file manager. The label adapts to the platform (Finder / File Explorer /
  file manager).

## [0.8.0] – 2026-07-01

### Added

- **File nesting**: related files are now grouped under a parent node, like Visual Studio —
  `appsettings.*.json` under `appsettings.json`, `.xaml.cs` code-behind under `.xaml`,
  `.Designer.cs`/`.cs` under `.resx`, and `*.min.css`/`*.min.js` under their source. The
  existing `.razor` companion nesting now runs through the same engine. Toggle it with the
  new `csharpSolutionExplorer.fileNesting.enabled` setting (default: on).

## [0.7.0] – 2026-06-30

### Added

- **Open in Editor on projects**: right-click a project to open its `.csproj` file in the
  editor — the command sits at the top of the context menu, mirroring the existing
  "Open in Editor" on solution nodes.

### Changed

- A project's own `.csproj` is no longer shown as a child file under the project node.
  Open it via the new **Open in Editor** command instead.

## [0.6.0] – 2026-06-30

### Added

- **New Project…**: right-click a solution or solution folder to scaffold a new project from
  a `dotnet new` template (Console, Class Library, Web API, MVC, Razor Pages, Blazor, Worker,
  and xUnit/NUnit/MSTest test projects). The project is created in a folder next to the
  solution and automatically registered in the `.sln`/`.slnx` file.
- **Rebuild**: forces a full recompile via `dotnet build --no-incremental` on both project
  and solution nodes.
- **Test**: runs `dotnet test` on both project and solution nodes.
- **Build on solutions**: the **Build** command (renamed from "Build Project") now also runs
  on solution nodes, not just projects.

## [0.5.0] – 2026-06-30

### Added

- **Dependencies tree**: each project now shows a `Dependencies` node that groups its
  references into Visual Studio-style categories — `Frameworks`, `Analyzers`, `Packages`,
  and `Projects` (empty categories are hidden). The tree is resolved from
  `project.assets.json` after a restore for full fidelity (including transitive packages),
  falling back to parsing the `.csproj` directly when no restore has run.
- **NuGet package management**: right-click a project, its `Dependencies` node, or the
  `Packages` category to **Add Package…** — a Quick Pick searches nuget.org live as you
  type and a second pick chooses the version. Direct packages gain **Update Package…** and
  **Remove Package**. Writes go through the `dotnet` CLI so versions resolve and a restore
  keeps the tree (including transitive packages) in sync.
- **Outdated package indicator**: direct packages with a newer stable version on nuget.org
  are flagged as `installed → latest` (highlighted) with a one-click **Update to Latest
  Version** action, alongside the regular Update/Remove. Version lookups run when the
  `Packages` node is expanded, are cached for the session, and can be disabled via the new
  `csharpSolutionExplorer.nuget.checkForUpdates` setting.
- **Project references**: **Add Project Reference…** (on a project, its `Dependencies` node,
  or the `Projects` category) lets you pick one or more other projects to reference;
  **Remove** drops a direct reference. Each reference is expandable to reveal the referenced
  project's own references — fully recursive, dimmed, with cycle protection.
- **Restore / Clean**: `dotnet restore` and `dotnet clean` are available as context commands
  on both project and solution nodes, running in a dedicated terminal like Build/Run.

## [0.4.0] – 2026-06-30

### Added

- Companion files are now nested under their `.razor` file in the tree, just like Visual Studio.
  Any sibling named `Foo.razor.*` (e.g. `Foo.razor.cs`, `Foo.razor.css`, `Foo.razor.js`) appears
  as a child of `Foo.razor`. The Razor node shows a collapse arrow; clicking it reveals the
  companions. `.razor` files without companions, and unpaired `*.razor.*` files (no matching
  `.razor`), continue to appear as normal flat nodes.

## [0.3.0] – 2026-06-30

### Added

- Solution folders with path-like names (e.g. `src/base/MyLib`) are now automatically
  displayed as a proper nested folder hierarchy in the tree view. Virtual path-segment
  nodes are expanded by default and have no context-menu actions; real leaf folders retain
  their full rename/delete/move context menu.

## [0.2.0] – 2026-06-29

### Added

- **New Item submenu** with five new commands: New Record…, New Enum…, New Struct…, New Razor Component…, New File…
- All C# and Razor templates are fully configurable via VS Code settings (`csharpSolutionExplorer.templates.*`)
- Template variables: `${namespace}`, `${name}`, `${filename}`, `${date}`, `${cursor}` (sets initial cursor position)
- Razor component name validation enforces the Blazor convention (must start with an uppercase letter)
- Refactored New Class and New Interface to use the same template engine (both now support `${cursor}` and all template variables)

## [0.1.1] – 2026-06-28

### Fixed

- Delete Solution Folder: warning text now accurately states that contained
  projects are removed from the solution (not moved to parent level)
- Add Existing Project: file picker now correctly accepts .fsproj and .vbproj
  in addition to .csproj

## [0.1.0] – 2026-06-28

### Added

- Initial Solution Explorer view in a dedicated Activity Bar container.
- `.sln` and `.slnx` parsing to discover referenced C# projects and Solution Folders.
- Disk-based Folders/Files tree under each project.
- Refresh command and view-title refresh button.
- Click-to-open for file nodes.
- FileSystemWatcher-based automatic tree refresh.
- Multi-root workspace support, with loose top-level `.csproj` fallback when no `.sln` is present.
- New Class command: prompts for a class name, derives a namespace from the project and folder structure, and creates a `.cs` file.
- New Interface command: same as New Class but creates an interface stub.
- New Folder command: creates a folder inside a project or existing folder.
- New Solution Folder command: adds a Solution Folder entry to `.sln` / `.slnx`.
- Rename command: renames files, folders, projects, and Solution Folders (project rename also updates the `.sln`/`.slnx` entry and root folder).
- Delete command: deletes files and folders to trash; deletes a project's root folder to trash and removes its entry from the solution file.
- Add Existing Project command: picks a `.csproj`/`.fsproj`/`.vbproj` and adds it to the solution.
- Remove from Solution command: removes a project reference from the solution file (without deleting files on disk).
- Build Project command: runs `dotnet build` for the selected project in a dedicated terminal.
- Run Project command: runs `dotnet run` for the selected project in a dedicated terminal.
- Open in Editor command: opens the raw `.sln` or `.slnx` file in the VS Code editor.
- Drag-and-drop support: move projects between Solution Folders (or to root) by dragging in the tree.
- Settings gear button in the view title for quick access to extension settings.
- `confirmMove` setting: toggles confirmation dialog before drag-and-drop moves.
