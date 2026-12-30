[← Documentation](README.md)

# Where this is going

The goal: **everything Visual Studio offers for .NET, inside VS Code.** It is not meant as a
1:1 copy. It should be better where VS Code allows it, the way Rider goes beyond Visual Studio.
It is written for people who know Visual Studio and for everyone on Linux and macOS, where there is
no Visual Studio. Razor and Blazor count as much as C#.

It runs in VS Code and in VSCodium, installs from the VS Marketplace or Open VSX, and needs no
Microsoft-only extension: the language server (Roslyn) and the debugger (netcoredbg) are open
source.

## Today

- [Solution Explorer](solution-explorer.md): the solution tree, one active solution, file nesting,
  and problem markers.
- [C# and Razor language features](language-server.md) from the Roslyn language server, plus
  [Razor formatting](razor-formatting.md).
- [F5 debugging](debugging.md) with launch profiles and a startup project, C# and Razor alike, and
  Blazor WebAssembly in the [browser](browser.md) of your choice.
- [Hot Reload](debugging.md#hot-reload): saved changes reach the running app, without the debugger.
- [Test Explorer](test-explorer.md) with coverage and a live dashboard.
- [Dependencies and the NuGet manager](nuget.md).
- [Error List](error-list.md) and [Project Properties](project-properties.md).

## Next

Roughly in this order, without dates:

- **Refactorings as in Visual Studio**: sync namespaces with folders, move a type to its own file,
  and similar.
- **Unload projects** and **solution filters** (`.slnf`).
- **Templates and wizards**: new project and item dialogs, Publish.
- **More in the Diagnostics window**: which method takes the time, and what keeps an object in memory.

Ideas and wishes are welcome as [issues](https://github.com/Jomblebee/csharp-solution-explorer/issues).
