[← Documentation](README.md)

# C# Language Server (experimental)

The extension can provide C# language features — IntelliSense, diagnostics, hover, go-to-definition — itself, using the open-source **Roslyn** language server (`Microsoft.CodeAnalysis.LanguageServer`). This is the first step toward a C#/.NET experience that does not depend on any Microsoft-proprietary extension.

- **Downloaded, not bundled.** On first use the correct build for your platform is downloaded from the public Azure feed and cached globally (per version), so the extension ships as a single cross-platform VSIX and no Microsoft binaries live in the repository. A progress notification is shown during the one-time download (~55–60 MB).
- **Loads the active solution.** The server opens the same solution the Solution Explorer shows; **Switch Solution…** restarts it with the new one, and while several solutions exist and none is chosen it waits — see [The active solution](solution-explorer.md#the-active-solution). The `loadMode` setting can still make it load projects instead — see [Load mode](#load-mode).
- **Stays out of the way of the Microsoft C# extension.** If `ms-dotnettools.csharp` is installed, this extension's server automatically stays off so you never run two language servers. Disable that extension to use this one.
- **Dedicated view.** A **C# Language Server** section at the bottom of VS Code's File Explorer (collapsed until you open it) shows the live status (downloading / starting / running / failed), the version and platform, the loaded solution or projects, and the current activity — with the [server actions](#server-actions) in its title bar. Superseded versions are pruned automatically on start.
- **Crash recovery.** If the server process dies on its own (Roslyn aborts on an unhandled exception in a request handler), the session is brought back up automatically — including the `solution/open` handshake, so the reloaded server has your solution again instead of coming back empty. Up to four restarts inside three minutes, with a growing backoff (1 s → 3 s → 10 s → 30 s); beyond that the server stays down with a **Restart** / **Show Logs** notification and a `failed` status. The status view shows *Server crashed — restarting…* while a recovery is pending, and an explicit **Restart Server** clears the crash history.
- **Syntax highlighting** for `.cs` and for Razor (`.razor` / `.cshtml`) is contributed by the extension, so both work without the Microsoft C# extension too. Razor files also get a dedicated **ASP.NET Razor** language mode (comment toggling, bracket matching).
- **Test CodeLens.** The **Run Test** / **Debug Test** lenses the server puts above a test method work: the run happens inside the server and streams its stages into a progress notification and the **C# Tests (Language Server)** output channel, and **Debug Test** attaches the extension's debugger (netcoredbg) to the test host. These are separate from the [Test Explorer](test-explorer.md), which keeps its own `dotnet test` / MTP runs and reports results into the test tree.
- **Razor language features via cohosting (on by default).** The open-source Razor language service ships **inside** the Roslyn server package and loads **into the same Roslyn process** (no second server), with Roslyn handling the C# parts and VS Code's built-in HTML service the HTML parts. It is **enabled by default** (`csharpSolutionExplorer.languageServer.razor.enabled`): the pinned server has built-in Razor support that the server wires up itself, so `.razor` / `.cshtml` files get hover, completion, semantic highlighting and diagnostics with no extra setup. An older server set via a `version` / `serverPath` override (older than `RAZOR_COHOST_MIN_SERVER_VERSION` in `src/languageServer/roslynPackage.ts`) falls back to syntax highlighting and the language mode.

- **Formatting for C# and Razor.** The extension contributes itself as `editor.defaultFormatter` for `csharp` and `aspnetcorerazor`, so **Format Document**, **Format Selection** and format-on-save work without the Microsoft C# extension. C# formatting comes from Roslyn's own handlers. Razor is a round trip: the server has no HTML formatter, so it asks the extension to format the projected HTML with VS Code's built-in HTML service and then adds the Razor and C# parts. One consequence worth knowing: with `html.format.enable` set to `false` there is no HTML formatter to ask, and the server then formats Razor files **not at all** rather than partially. The protocol and the versions it was verified against are written up in [Razor formatting](razor-formatting.md).

Settings live under `csharpSolutionExplorer.languageServer.*`; the [settings table](settings.md) lists all of them, from turning the server or Razor cohosting off, pinning a version and pointing at a locally installed server (`serverPath`, for offline/enterprise use) to `loadMode`, `diagnosticsScope`, `reportInformationAsHint` and `restoreForeignProjects`. Changing any of them restarts the server.

> Razor **debugging** is **not** included yet. The current Razor status (cohosting vs. highlighting only, with the reason) is shown in the **C# Language Server** view.

## Shortcuts (snippets)

As in Visual Studio, a short word becomes a whole piece of code: `prop` and Tab writes a property, and
Tab again moves on to its type and its name. After a C# keyword such as `for` or `if`, press Tab
twice: the first completes the word, the second writes the block.

| Shortcut | Gives |
| --- | --- |
| `prop` | Property with get and set |
| `propg` | Property that only the class itself can set |
| `propfull` | Property with its own field |
| `ctor` | Constructor |
| `indexer` | Indexer |
| `svm` | Main method without a result |
| `sim` | Main method with an exit code |
| `class` | Class |
| `interface` | Interface |
| `struct` | Struct |
| `record` | Record |
| `enum` | Enum |
| `exception` | Exception class |
| `cw` | Console.WriteLine |
| `if` | if statement |
| `else` | else |
| `for` | for loop |
| `forr` | for loop that counts down |
| `foreach` | foreach loop |
| `while` | while loop |
| `do` | do … while loop |
| `switch` | switch statement |
| `try` | try … catch |
| `tryf` | try … finally |
| `using` | using statement |
| `lock` | lock statement |
| `#if` | #if … #endif |

- `ctor` takes the class name from the file name; type over it when the class is called differently.
- `prop`, `propg`, `propfull` and `cw` also work in Razor files.
- To put code you have already written into an `if`, `try` or another block, select it and run
  **Surround with Snippet…** from the Command Palette.
- The shortcuts work without the language server too. To keep Tab from expanding a word, set
  `editor.tabCompletion` to `off` under `[csharp]` in your settings.

## Inlay hints, CodeLens and hierarchies

- **Inlay hints** show parameter names and inferred types inside the code. Two kinds are **on** by
  default: names before literal arguments (`Format(upper: true)`) and the type behind `var`.
  - `csharpSolutionExplorer.languageServer.inlayHints.parameterNames`: `none`, `literals` (default)
    or `all`.
  - `csharpSolutionExplorer.languageServer.inlayHints.types`: `none`, `var` (default; also
    `foreach`, `out var` and deconstructions) or `all` (also lambda parameters, `new()` and
    collection expressions).
  - To turn them all off, set both to `none`, or VS Code's `editor.inlayHints.enabled` to `off`.

  In Razor files the server ignores these options, so the extension drops hints itself, judged by the
  code around each one. Two limits there: `all` still names literal arguments only, as the server
  sends no other names, and a type shows under `var` only when `var` stands before the name on the
  same line.
- **CodeLens** shows the reference count above types and members (a click lists the references) and
  **Run Test** / **Debug Test** above tests. `…codeLens.references` and `…codeLens.tests` turn them
  off one by one, `editor.codeLens` turns off all of them.
- **Call and type hierarchy** need no setting: **Show Call Hierarchy** and **Show Type Hierarchy** in
  the editor's context menu.

Changing an inlay hint or CodeLens setting does not restart the server.

## Go to Definition into libraries

**Go to Definition** (F12) on something from the .NET libraries or a NuGet package opens a
C# file (write-protected on disk) with highlighting, hover and further F12. What it shows:

- **The original source** when the library carries it in its symbols (embedded sources).
- **Decompiled code** for NuGet packages and libraries such as `Console` and LINQ.
- **Signatures only** for many basic .NET types, such as `string`, `List<T>`, `Math`, `File` and
  `Uri`: those whose reference assembly only forwards to the implementation. The server does not
  decompile these, and there is no setting that changes it.

`csharpSolutionExplorer.languageServer.navigation.decompiledSources` set to `false` shows signatures
instead of decompiled code. `…navigation.sourceLinkAndEmbeddedSources` set to `false` ignores the
library's own sources. **Source Link** (sources downloaded from the library's repository) is not
available: in our tests the server downloaded nothing and showed decompiled code, so the extension
fetches no files from the internet here. The server writes these files to a `MetadataAsSource` folder
in the system's temp directory and removes them when it stops. A tab left open over a restart keeps
its text, without errors or warnings.

## Sorting `using` lines

**Format Document** and format on save also sort the `using` lines. They only sort: unused `using`
lines are kept, none are removed. Formatting a selection or while typing leaves their order alone,
and so does everything with `csharpSolutionExplorer.languageServer.formatting.sortUsings` set to
`false`. `System` comes first, `global using` before the
others and aliases last; `dotnet_sort_system_directives_first` and
`dotnet_separate_import_directive_groups` in `.editorconfig` are respected. A comment moves with the
line below it, a comment at the top of the file stays there, and a file whose `using` lines contain
`#if` is left as it is.

## What the server offers

What the pinned server advertises when it starts (`initialize` and `client/registerCapability`; the
Razor entries come with the latter). `test/integration/suite/serverOffer.ts` compares these names
with `serverOffer.json`, so an update that adds or drops one fails until this table is checked.
"Yes" without a setting means VS Code's language client handles it by itself.

| Feature | Server offers | We use it | Setting, or reason why not |
| --- | --- | --- | --- |
| Completion, signature help, hover | C#, Razor | yes | |
| Diagnostics | C#, Razor, XAML | yes | `diagnosticsScope`, `reportInformationAsHint`; XAML files are not sent to the server |
| Definition, type definition, implementation, references | C#, Razor (no Razor type definition) | yes | |
| Rename, code actions | C#, Razor | yes | |
| Formatting: document, range, while typing | C#, Razor | yes | `editor.formatOnType`, `editor.formatOnSave` |
| Auto insert (`///`, braces, tags) | C#, Razor | yes | |
| Document and workspace symbols, highlights | C#, Razor | yes | |
| Folding, selection ranges | C#, Razor | yes | |
| Semantic highlighting | C#, Razor | yes | `editor.semanticHighlighting.enabled` |
| Inlay hints | C#, Razor | yes | `inlayHints.parameterNames` (`literals`), `inlayHints.types` (`var`) |
| CodeLens: reference counts, run/debug test | C#, Razor | yes | `codeLens.references`, `codeLens.tests` (on) |
| Call hierarchy, type hierarchy | C#, Razor | yes | |
| Source-generated documents | C# | yes | |
| Go to Definition into libraries | C# | yes | `navigation.decompiledSources`, `navigation.sourceLinkAndEmbeddedSources` (on); no Source Link download, signatures only for forwarded .NET types |
| Sorting `using` lines on format | C# | yes | `formatting.sortUsings` (on; only sorts, never removes) |
| Updating usages when a `.razor` file is renamed | Razor | yes | tags, code and the nested `.razor.cs` / `.razor.css` follow; Rename in the Solution Explorer also saves them |
| Linked editing (both tags at once) | Razor | yes | `editor.linkedEditing` (off in VS Code) |
| Colour swatches | Razor | yes | in `style` attributes (also of components) and `<style>` blocks |
| Declaration, document links, inline values, inline completion | no | | |
| Options we do not set (the server's default applies): completion details, remarks in hover, where new members go, Razor formatting style | yes | no | each would be a setting of its own; add when asked for |

## Server actions

The `C#` item in the status bar opens **Server Actions…**, a menu with **Start** or **Stop** (whichever
applies), **Restart**, **Show Logs**, **Open Cache Folder**, **Clear Cache & Re-download**, **Status
Details…** (focuses the C# Language Server view) and **Settings…**. The same actions are commands in
the Command Palette under *C# Language Server*: **Start Server**, **Stop Server**, **Restart Server**,
**Show Server Logs**, **Open Server Cache Folder** and **Clear Server Cache** (stops the server,
deletes the download cache and downloads the current version again). The C# Language Server view
has Start/Stop, Restart and Show Logs in its title bar and the two cache commands in its `…` menu.

## Load mode

`csharpSolutionExplorer.languageServer.loadMode` chooses what the server opens. Projects referenced
through `ProjectReference` always load as well; the mode only picks the entry point.

- `auto` (default): the [active solution](solution-explorer.md#the-active-solution); without any solution,
  every `.csproj` in the workspace. While several solutions exist and none is chosen, it waits.
- `solution`: only the active solution, never loose projects.
- `projects`: every `.csproj` in the workspace, ignoring solution files; switching the solution does
  not restart the server.
- `openProjects`: only the projects that own the open editors, read when the server starts.

## Build configuration

The server loads the projects with the [build configuration](debugging.md) chosen in the
Solution Explorer (**Debug** unless you pick another), so `#if DEBUG` code and everything conditioned
on `$(Configuration)`, also in `Directory.Build.props`, is what a build sees. Picking another one
restarts the server. It gets the value as the environment variable `Configuration`: a project that
sets the property itself keeps its own value, and a solution's mapping of its configurations to other
project configurations is not applied.

## Suggestions show as hints

Diagnostics of severity Information, such as CA1822 (member can be static) or IDE0059 (unnecessary
assignment), show as hints: faint dots under the start of the code instead of a squiggle, as Visual
Studio shows suggestions, and they stay out of the Problems panel. Microsoft's C# extension does the
same by default. Set `csharpSolutionExplorer.languageServer.reportInformationAsHint` to `false` to
see them as Information.

## Projects restored elsewhere

A restore writes absolute paths into each project's `obj/project.assets.json`: the NuGet package
folder and the project's own path. When one folder is used from two places, such as a dev container
and its host, or is copied to another machine, the file written in one place is wrong in the other.
The language server then cannot load those projects (its log says a package "was not found"), and
because the file is present its own automatic restore does not step in. Only the files you have open
get errors and warnings, so a solution full of unloaded projects looks like one with few problems.

After loading, the extension checks every project of the solution for this. When it finds some, it
names them in the C# Language Server log and asks, in an error notification that stays until you
answer: **Restore** (runs `dotnet restore` for the solution, then restarts the server), **Always
Restore** (the same, and from then on without asking) or **Don't Restore**. `csharpSolutionExplorer.languageServer.restoreForeignProjects` sets this to `ask`
(default), `always` or `never`. When the projects still do not fit after a restore, the extension
says so instead of restoring again.

To avoid it for good, give each place its own build folders: with
`BaseIntermediateOutputPath` and `BaseOutputPath` set in `Directory.Build.props` from an environment
variable that only the dev container sets, host and container never share an `obj` folder. Name
them `obj.<suffix>` and `bin.<suffix>` (for example `obj.devcontainer`): the extension then hides
them from the tree, ignores them in searches, watchers and the F5 up-to-date check, and reads the
`project.assets.json` that fits this machine, whichever of the folders it is in.

The language server's own messages, such as "There were problems loading project X. See log for
details.", show as VS Code notifications; their **Show C# logs** button opens the C# Language Server
log.

## Known issue: `#` or `;` in the folder path

When the folder of a project holds `#` or `;` (for example `C# Projects`), analyzers that compare
against the folder, such as IDE0130 (namespace does not match folder structure), report nothing.
MSBuild writes the project folder into a generated `.editorconfig`, where Roslyn reads `#` and `;` as
the start of a comment and so cuts the path off. This is a .NET bug
([dotnet/roslyn#51692](https://github.com/dotnet/roslyn/issues/51692)), not one of this extension:
`dotnet build` and Visual Studio miss these diagnostics the same way. The **C# Language Server**
output channel says so once when it loads such a folder. Moving the folder to a path without `#`
and `;` brings the diagnostics back.

The same bug gives a newly added Razor component a wrong namespace in the editor for a moment, made of
the rest of the path (`App.__x.src.App.Components`). Until the server has read the project's rewritten
settings, usually within a second, other files do not find the component, and renaming it leaves the
class name in its `.razor.cs` unchanged. The extension tells the server about that change itself in such
folders, because VS Code on Linux can miss it. It looks in the project's `obj` folder; if your project
puts these files elsewhere and a new component is not found, use **Restart Server**. Builds are not
affected.

## Migrating from the Microsoft C# extension

Contributed defaults **lose to your own settings**, and VS Code merges language-override blocks
key by key — so trimming a block is not enough, the `editor.defaultFormatter` key itself has to go.
Delete these from your `settings.json`:

```jsonc
"[csharp]":          { "editor.formatOnSave": false, "editor.defaultFormatter": "ms-dotnettools.csharp" },
"[aspnetcorerazor]": { "editor.formatOnSave": true, "editor.formatOnType": true, "editor.defaultFormatter": "ms-dotnettools.csharp" },
"[razor]":           { "editor.formatOnSave": true, "editor.formatOnType": true, "editor.defaultFormatter": "ms-dotnettools.csharp" },
```

Then add back only what is a genuine preference of yours — the formatter and Razor's
format-on-type now come from the extension:

```jsonc
"[aspnetcorerazor]": { "editor.formatOnSave": true },
```

The `[razor]` block can go entirely: that language id is not contributed by this extension
(`.cshtml` files use `aspnetcorerazor`), and with `ms-dotnettools.csharp` gone nothing defines it.

Finally, **disable or uninstall `ms-dotnettools.csharp`**. While it is installed this extension's
server stays off by design, and formatting has nothing behind it — the extension will say so the first time
you try to format rather than leaving you with VS Code's bare "cannot format" error.
