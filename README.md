# C# Solution Explorer

**Everything you need for C# and Blazor in VS Code: solution tree, IntelliSense, debugging, tests
and NuGet, in one extension.** Works in VS Code and VSCodium, from the VS Marketplace or Open VSX,
with no Microsoft-only extension required.

[![VS Marketplace](https://badgen.net/vs-marketplace/v/jomblebee.jomblebee-csharp-solution-explorer?label=VS%20Marketplace&color=0066b8)](https://marketplace.visualstudio.com/items?itemName=jomblebee.jomblebee-csharp-solution-explorer)
[![Installs](https://badgen.net/vs-marketplace/i/jomblebee.jomblebee-csharp-solution-explorer?label=installs&color=0066b8)](https://marketplace.visualstudio.com/items?itemName=jomblebee.jomblebee-csharp-solution-explorer)
[![Open VSX](https://img.shields.io/open-vsx/v/jomblebee/jomblebee-csharp-solution-explorer?label=Open%20VSX&color=a60ee5)](https://open-vsx.org/extension/jomblebee/jomblebee-csharp-solution-explorer)
[![Open VSX downloads](https://img.shields.io/open-vsx/dt/jomblebee/jomblebee-csharp-solution-explorer?label=downloads&color=a60ee5)](https://open-vsx.org/extension/jomblebee/jomblebee-csharp-solution-explorer)
[![CI](https://img.shields.io/github/actions/workflow/status/Jomblebee/csharp-solution-explorer/ci.yml?branch=main&label=CI)](https://github.com/Jomblebee/csharp-solution-explorer/actions/workflows/ci.yml)
[![VS Code ≥ 1.106](https://img.shields.io/badge/VS%20Code-%E2%89%A51.106-007ACC)](https://code.visualstudio.com/)
[![Works in VSCodium](https://img.shields.io/badge/works%20in-VSCodium-2f80ed)](https://vscodium.com/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[Documentation](docs/README.md)** · **[Changelog](CHANGELOG.md)** · **[Issues](https://github.com/Jomblebee/csharp-solution-explorer/issues)**

![The Solution Explorer with problem markers, a C# file and the Error List](resources/screenshots/hero.png)

## What you get

- **[Solution Explorer](docs/solution-explorer.md)**: your `.sln`/`.slnx` as in Visual Studio, with
  dependencies, file nesting and problem markers.
- **[C# and Razor IntelliSense](docs/language-server.md)** from the open-source Roslyn language
  server: completion, errors, navigation, refactorings and formatting, plus shortcuts such as `prop`.
- **[F5 debugging](docs/debugging.md)** with startup project, launch profiles and an external
  terminal, using the open-source netcoredbg debugger. Web projects open in the
  [browser you choose](docs/browser.md), Blazor WebAssembly breakpoints included.
- **[Diagnostics window](docs/debugging.md#diagnostics-window)**: memory and CPU of your program while
  you debug, and which objects take the memory.
- **[Hot Reload](docs/debugging.md#hot-reload)**: save, and the running app has the change.
- **[Test Explorer](docs/test-explorer.md)** for MSTest, xUnit, NUnit and TUnit, with coverage and a
  live dashboard.
- **[NuGet](docs/nuget.md)**: browse, install, update and consolidate packages for the whole
  solution.
- **[Error List](docs/error-list.md)** and **[Project Properties](docs/project-properties.md)** as
  in Visual Studio.

## See it in action

**Debug with F5.** Build, start and stop at a breakpoint, with no `launch.json` to write.

![Stopped at a breakpoint in a Blazor app](resources/screenshots/debugging.png)

**Run your tests.** Every test framework in one run, results live, failures one click away.

![The Testing view and the Test Run Dashboard](resources/screenshots/tests.png)

**Manage packages.** One place for the NuGet packages of every project in the solution.

![The NuGet Package Manager](resources/screenshots/nuget.png)

## Quick start

1. Install the extension from the VS Marketplace or Open VSX.
2. Open a folder that contains a `.sln` or `.slnx`, and click the **C#** icon in the Activity Bar.
3. Pick a startup project and press **F5**.

You need the [.NET SDK](https://dotnet.microsoft.com/download) and VS Code ≥ 1.106. Details,
offline use and moving over from the Microsoft C# extension:
[Getting started](docs/getting-started.md).

## Where it's going

The goal is everything Visual Studio offers for .NET, inside VS Code. It should be better where VS
Code allows it, not a copy, with Razor and Blazor on par with C#. See the
[roadmap](docs/roadmap.md) for what is next.

## Contributing and license

Contributions are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md). [MIT](LICENSE) licensed. The
third-party components (TextMate grammars, npm packages, and the language server and debugger it
downloads) are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); all are permissive
open source.
