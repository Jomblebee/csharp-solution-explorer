[← Documentation](README.md)

# Debugging

Press `F5` to build the startup project and start debugging it directly — no `launch.json`, no
debugger picker. The extension brings its own debugger,
**[netcoredbg](https://github.com/Samsung/netcoredbg)** (Samsung, MIT), downloaded on the first
debug session (~3.4 MB) and cached; Microsoft's `vsdbg` is deliberately not used, since its licence
restricts it to Microsoft products.

VS Code has no API for "one extension owns F5", so the extension contributes its own `F5`
keybinding and only claims it while nothing else has a stake: `csharpSolutionExplorer.debug.handleF5`
is on, `csharpSolutionExplorer.debug.enabled` was on when the extension started (a later change
needs a window reload), the Microsoft C# extension is not installed, and `offerConfigurations` is
not `never`. This still applies even when the workspace has its own `launch.json` — turn off
`csharpSolutionExplorer.debug.ignoreLaunchJson` to make a `launch.json` the escape hatch again, or
`csharpSolutionExplorer.debug.handleF5` to turn the whole takeover off.

- **Ctrl+F5** (**Cmd+F5** on macOS) runs the startup project in the terminal
  `csharpSolutionExplorer.debug.f5Console` selects — an external OS window by default, the
  integrated terminal when it is set to `integratedTerminal`. It never stops: not at breakpoints, not
  at `Debugger.Break()`, not at an unhandled exception. VS Code still holds a session, so the
  Stop and Restart toolbar works on the running program; a plain `dotnet run` could not be driven
  from there. To run the program with nothing attached at all, use **Run in External Terminal** from
  a project's context menu. The integrated terminal is one per project and is reused by the next
  run — it stays open with the previous run's output above the new one, rather than a fresh terminal
  piling up on every start. An external OS window instead waits for Enter before it closes, since
  closing it would take its output with it. **Restart** respawns the program from scratch (build,
  terminal, new process) rather than re-attaching — the process the session owned is gone by then.
  In the Debug Console, too, it builds before it starts again.
- **Dev containers and other remote windows** (SSH, WSL) have no OS terminal to open. F5, Ctrl+F5 and
  the two external-terminal commands use the integrated terminal there, whatever
  `csharpSolutionExplorer.debug.f5Console` says; only `internalConsole` keeps F5 in the Debug Console.
- **The external terminal on Linux** is the one you set in VS Code's `terminal.external.linuxExec`, otherwise your
  system's default (`xdg-terminal-exec`, `x-terminal-emulator`), otherwise the first known one that is installed, such
  as Ptyxis, GNOME Terminal, Konsole, kitty or xterm. When none is there or it crashes, the program runs in the
  integrated terminal, and a message says why.
- **F5 in the integrated terminal** starts the program too, instead of being typed into the shell. If
  you have your own `terminal.integrated.commandsToSkipShell`, VS Code uses only that list; add
  `csharpSolutionExplorer.debug.start` and `csharpSolutionExplorer.debug.startWithoutDebugging` to it.
- **Web projects** open the [browser](browser.md) you chose, when the launch profile has
  `launchBrowser`; closing it ends the program. **Blazor WebAssembly** stops at C# breakpoints in the browser.
- **Startup project & launch profile**: two status bar items — startup project on the left,
  launch profile on its right — each a single click into its own picker, or use **Set as Startup
  Project** / **Select Launch Profile…** from a project's context menu. Launch profiles come
  straight from `Properties/launchSettings.json`, the same ones Visual Studio's run dropdown shows:
  their environment variables, `applicationUrl` and arguments apply to both debugging and **Run
  Project**. "Run without a launch profile" and "Use the default profile" are offered too. Profiles
  whose `commandName` isn't `Project` (e.g. `IISExpress`) are listed but can't be selected — they
  need Windows-only tooling.
- **Build configuration**: a third status bar item, left of the startup project, shows the active
  configuration (`Debug` by default) and opens a picker on click (**Select Build Configuration…** in
  the Command Palette). It offers `Debug`, `Release` and whatever the startup project declares in
  `<Configurations>`. The choice is kept per workspace and passed as `-c` to every debug start and to
  Build, Rebuild, Run, Test and Clean from the tree. A `"configuration"` field in `launch.json` still
  wins for that configuration.
- **Debug Startup Project in External Terminal** (editor title bar, Command Palette): netcoredbg has no way to show a *debugged* program's real console — everything it
  launches funnels into the Debug Console, breaking interactive input (`Console.ReadLine()`) and
  anything that depends on a real terminal. This command builds the project, spawns it in a real OS
  terminal instead (the same mechanism as Ctrl+F5), and attaches the debugger to that process.
  `csharpSolutionExplorer.debug.f5Console` routes plain F5 through the same flow instead of only
  offering it as a separate command. The program waits before its first line until the debugger is
  attached, so breakpoints and exceptions there are caught. A small .NET start-up hook of the
  extension does that (`DOTNET_STARTUP_HOOKS`, source in `src/debug/startupHook/`); your own hooks
  still run, and programs yours starts do not wait. Without a debugger after 30 seconds, the program
  just runs. In a program that switches start-up hooks off (`StartupHookSupport`), the first lines can
  still be over before the debugger is there.
- **Set as Default Debugger** writes a `launch.json` pinning this debugger first — useful when
  another C# debug extension is installed and F5 is therefore not taken over.
- **Readable thread names** in the call stack: recovered from `/proc/<tid>/comm` on Linux; macOS and
  Windows show `Thread <id>` instead, since reading them natively would mean a per-platform native
  dependency for a label.

## Diagnostics window

F5 opens the **Diagnostics** window on the right. While your program runs, it draws once per second:

- **Memory**: *Process* is what the whole program uses, *Objects* what your .NET objects take. *Objects* can be
  higher: memory that was reserved but never written to does not count for the process.
- **CPU**: the share of all cores together, so one busy core of eight is about 12 %.
- **Garbage collections**: short orange lines; a tall one is a full collection, which goes through all objects.

Dashed red lines show where the program stopped, for example at a breakpoint. Nothing is measured while it stands
still. Point at a chart to read the values of that moment. After the end the curves stay until the next start;
a run longer than an hour keeps the last hour.

### Memory snapshots

**Take snapshot** lists all .NET objects of the running program by type, with their number and size. To find out what
fills up the memory, take one, use your program for a while, and take another: *Change* then shows by how many bytes each
type grew or shrank. Click a column to sort by it, and filter for your namespace to see only your own types. The size is
that of the objects themselves, without what they refer to: a list of orders is small, the orders count on their own.

- A snapshot runs a full garbage collection first, so only objects that are still in use are listed.
- The program stands still meanwhile, for a moment or, with millions of objects, for a few seconds. It then also needs
  about 50 bytes of memory per object for a short time.
- At a breakpoint no snapshot is possible, since nothing in the program runs then. Continue it first.
- The last ten snapshots of a run are kept, until the next start.

### Turning it off

To keep the window closed, clear **Open when debugging starts** in it, or turn off
`csharpSolutionExplorer.debug.openDiagnostics`. Then nothing is measured until you open the window yourself, with
**View: Open View…** > **Diagnostics**. Ctrl+F5, Hot Reload and debugging a test do not use it.

The values come straight from the program's own .NET diagnostic port, without a further tool or download. A program
that turns the port off (`DOTNET_EnableDiagnostics_IPC=0`) reports none. While it is measured, the call stack lists one
more thread, *.NET Counter Poller*.

## Logpoints and hit counts

netcoredbg has neither, so the extension adds them: the program stops for a moment, the message is
written or the hit counted, and it goes on. That takes about 3 ms for each hit.

- **Logpoints** (right-click next to a line, **Add Logpoint…**) write to the Debug Console. `{expression}`
  is replaced by its value, `\{` and `\}` are plain braces. An expression that fails shows its error in the
  message.
- **Hit counts**: `5` or `==5` stops at the fifth hit only, `>5`, `>=5`, `<5` and `<=5` at the hits they name,
  `%5` at every fifth. With a condition, only hits that meet it count. Anything else makes the
  breakpoint grey, with the reason when you point at it. Function breakpoints have them, too.
- A count goes on when you change other breakpoints, and starts anew when you change the breakpoint itself
  or restart the program.
- **Stepping** over a call with a logpoint in it works. It ends at the logpoint, with a note in the Debug
  Console, when another thread meets the logpoint while the one you step in waits, for example for a lock:
  netcoredbg cannot continue the step there.

## Values

- **Collections**: `List`, `Dictionary`, `HashSet`, `Queue` and `Stack` show `Count = 3` and their items;
  **Raw View** has the fields. Items of large ones and of arrays come in groups of a hundred. Items can
  be changed, except those of a `HashSet`. Classes derived from these types and other collections show their fields.
- **Dates and Guids**: `DateTime`, `DateOnly`, `TimeOnly`, `TimeSpan` and `Guid` show their value. Records and
  `DateTimeOffset` do not; add `.ToString()` in the watch window.
- None of this runs code of your program. Expanding an object of your own does: netcoredbg reads its properties.
- **`.Length`** of strings and arrays works in the watch window, the Debug Console, on hover and in the
  conditions of breakpoints, but not in an expression that also calls a method.
- **Hover** evaluates names such as `person.Name.Length` or `numbers[1]`. Like in Visual Studio, that reads the
  property you point at; methods are never called.

## Hot Reload

**Run with Hot Reload** runs a project with `dotnet watch`: edit, save, and the running program takes the
change over. Start it with the flame next to ▶ in the Run & Search bar, from the Command Palette (both take
the startup project), or from a project's context menu. It uses the chosen launch profile and build
configuration.

- **No breakpoints.** The .NET runtime takes no such changes while a debugger is attached, so this
  is a way to run, not to debug. Use F5 for breakpoints.
- **What cannot be applied** (a new interface on a class, for example) restarts the program by itself. What it
  held in memory is lost. The page the extension opened loads again once the program is back; one you opened yourself may need a reload.
- **Stop** it with Ctrl+C in its terminal or by closing the terminal *Hot Reload: …*, which also shows
  what `dotnet watch` does. Starting it again while it runs shows that terminal and offers **Restart** and **Stop**.
- **Web projects** open the [browser](browser.md) as with Ctrl+F5, when the profile has `launchBrowser`; closing
  it ends the program. The page updates itself. With the .NET 11 SDK `dotnet watch` does that for Blazor, MVC
  and Razor Pages only; other pages, such as HTML from a minimal API, you reload yourself.
- **Release** builds are optimized, and an optimized program cannot be changed; the extension then offers
  Debug for this run.
- **In a dev container or other remote window** the page hears about changes on a second port, which the
  extension forwards. It has to get the same number on your computer; if it does not, a message
  says so, and you reload the page yourself. The same goes for the .NET SDK 10.0.1xx and 10.0.2xx when there is an
  HTTPS developer certificate in the container; 10.0.300 and later can do both.
- It needs the .NET 7 SDK or later.

## Skipping the build when nothing changed

`dotnet build` only recompiles what changed, but finding that out still costs a full MSBuild run:
every project in the reference graph is evaluated, restored and checked file by file — several
seconds per start on a large solution, even when nothing was touched. So, like Visual Studio's fast
up-to-date check, the extension first looks for itself. When the last successful build in this
window started, it noted every input file of the startup project and everything it references;
if none of them is newer now, none was added and none removed, the build is skipped and the program
starts at once. The status bar shows *build skipped* for a few seconds.

What counts as an input mirrors what the SDK builds from: source, Razor, `.resx`, `.json`, `.config`,
scoped `.razor.css` / `.razor.js`, everything under `wwwroot`, any file a project item names
(`<None Update="Data\**" CopyToOutputDirectory=…>`, `<Compile Include="..\Shared\X.cs">`), and the
`Directory.Build.*`, `Directory.Packages.props`, `global.json`, `nuget.config` and `.editorconfig`
files above the projects. Logs, databases and other runtime data an app writes into its own project
folder do not count, so a running app does not force the next build; `bin`, `obj` (also as
`bin.<suffix>`/`obj.<suffix>`), `.git`, `.vs` and `node_modules` are never looked at.

It errs on the side of building. It builds as usual:

- on the first debug start in a window (the record lives in memory, not on disk),
- for a different configuration or target framework than the one last built,
- when a project includes files through an MSBuild property it cannot resolve, or references a
  project through one — those cannot be checked without MSBuild (simple properties the project
  defines from its own folder are resolved),
- when a project folder contains a symlinked directory, or more than 200,000 entries,
- when the program it would launch is missing (after `dotnet clean`, say).

A git branch switch rewrites the timestamps of every file it touches, so it builds after one. The
**C# Debugger** output channel says on every start whether the build ran and why. To always build,
turn off `csharpSolutionExplorer.debug.skipBuildWhenUpToDate`.

## Linux requirements

The netcoredbg release this extension pins needs a recent glibc. On a Linux system with an older
one, such as Debian 12 or Ubuntu 22.04 (also the base of some .NET SDK container images), the
extension downloads an older netcoredbg release instead and says so in the **C# Debugger** output.
It reads the glibc version of the machine it runs on, which in a remote window or dev container is
the remote one. A release you name in `csharpSolutionExplorer.debug.version` is used as is.

Systems with an older glibc or libstdc++ than the older release needs, and musl-based ones such as
Alpine, have no working published build: build netcoredbg there and set
`csharpSolutionExplorer.debug.debuggerPath`.

## Known limits of netcoredbg

netcoredbg is not on par with the proprietary `vsdbg`. Expression evaluation is weak: locals, arithmetic,
properties, indexers and method calls work, but lambdas and LINQ queries with them, casts, `new`, `?.Length`
and `$""` fail in the watch window. Async call stacks show raw state-machine frames. There is no Just My
Code, Source Link or dump debugging, and [Hot Reload](#hot-reload) works only without the debugger.
Breakpoints, stepping, the call stack and the locals view are solid. Verified against .NET 10 on Linux x64 and macOS arm64, for console and ASP.NET Core apps.

netcoredbg gives a program 5 seconds to start. In the Debug Console, F5 starts a slower one once more by
itself; the first start after a build is often the slow one. If that does not help, start it in a terminal
(`csharpSolutionExplorer.debug.f5Console`), where F5 waits longer.

On macOS arm64 the debug console always reports exit code 0 when the program ends, whatever it
returned: a netcoredbg bug ([Samsung/netcoredbg#256](https://github.com/Samsung/netcoredbg/issues/256)).
The program itself runs correctly; run it with Ctrl+F5 (Cmd+F5) in the terminal to see its real
exit code.

See [Settings](settings.md) for every `csharpSolutionExplorer.debug.*` option.
