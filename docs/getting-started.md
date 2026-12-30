[← Documentation](README.md)

# Getting started

## Requirements

- **VS Code 1.106 or newer**, or an editor that installs from Open VSX, such as VSCodium.
- **The .NET SDK**, with `dotnet` on your `PATH`. Building, running, testing, restoring, F5, the
  Test Explorer, NuGet, New Project, the Project Properties panel and the language server all use
  it. The language server runs on the .NET runtime that the SDK brings.
- **Internet access on first use**, for three downloads:
  - the Roslyn language server, from Microsoft's package feed, when the first C# file opens;
  - the netcoredbg debugger, from GitHub, at the first debug session;
  - nuget.org, for package search, details and the outdated-package check.

  Both downloads are kept and reused. To work fully offline, point
  `csharpSolutionExplorer.languageServer.serverPath` and `csharpSolutionExplorer.debug.debuggerPath`
  at copies you provide (see [Settings](settings.md)).

## Your first solution

1. Install **C# Solution Explorer** from the VS Marketplace or Open VSX.
2. Open a folder that holds a `.sln` or `.slnx` file. With several solutions you pick one on a
   start page; the choice is remembered (see [the active solution](solution-explorer.md#the-active-solution)).
   A folder without a solution shows its projects directly.
3. Click the **C#** icon in the Activity Bar. The language server loads the solution in the
   background; IntelliSense and errors follow once it is done.
4. Choose a startup project in the **Run & Search** bar and press **F5** (see [Debugging](debugging.md)).

The same steps, with a button for each, are in the walkthrough VS Code opens after the install. To
open it again: **Help › Welcome**, or **Welcome: Open Walkthrough…** in the Command Palette, then
**Get started with C# Solution Explorer**.

## Restricted Mode

The extension does not run in an untrusted folder (VS Code's Restricted Mode). Once you trust the
folder, it runs the .NET SDK and MSBuild on the projects, as the `dotnet` command line does, and
that executes the build logic the projects contain.

## Coming from the Microsoft C# extension

The extension brings its own language server and debugger and needs neither the C# extension nor the
C# Dev Kit. If the Microsoft C# extension is installed, this extension's language server stays off,
so the two do not run side by side. To switch, uninstall or disable the Microsoft extension and
remove settings that name it, as described in
[Migrating from the Microsoft C# extension](language-server.md#migrating-from-the-microsoft-c-extension).
