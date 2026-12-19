# Design: one active solution

Status: agreed; steps 1 and 2 implemented, step 3 open.

## Goal

Work like Visual Studio: exactly one solution is open at a time. The Solution Explorer, the C#
language server, Build Solution, the NuGet manager and the Test Explorer all work on that one
solution. The choice is remembered when the workspace is opened again, also in a dev container, and
**Switch Solution…** changes it.

Microsoft's C# Dev Kit behaves the same way: with one solution in the workspace it loads it, with
several it asks, and it "will remember which solution file was loaded last and automatically reload
that file when the workspace is loaded"
([project management](https://code.visualstudio.com/docs/csharp/project-management)).

## Today

Each feature picks solutions on its own:

| Feature                                      | Today                                                                        |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| Tree                                         | every solution found, one root each (`tree/solutionNodes.ts`)                |
| Language server                              | `languageServer.solutionPath`, else the shallowest solution (`roslynHandshake.ts`) |
| Build Solution (Ctrl+Shift+B)                | asks every time when there are several (`buildCommands.ts`)                  |
| NuGet manager (without a node)               | asks every time when there are several (`packageCommands.ts`)                |
| Test Explorer, startup picker, debug, New File, Properties, Add Reference | every project in the workspace, solutions ignored (`workspaceProjects.ts`) |

So the tree can show projects the language server never loaded, and Build Solution asks a question
the user already answered.

## Design

### One owner: `ActiveSolution`

A new service, created once at activation, is the only place that knows the active solution:

- `current`: the active solution file, or `undefined` (no solution: loose projects, as today).
- `candidates()`: the solutions discovery finds (excludes and `.gitignore` applied), shallowest first.
- `switchTo(file)`: makes `file` active and remembers it.
- `onDidChange`: fires after a switch, so every consumer updates.

### Which solution is active

On activation, and whenever the active file disappears, the first rule that applies wins:

1. **Remembered choice** of this workspace, if the file still exists.
2. **`csharpSolutionExplorer.solution` setting** (workspace), if set and the file exists. This is
   the repository's default, for a fresh clone or a rebuilt dev container.
3. **Exactly one candidate**: that one.
4. **Several candidates**: none is active yet; the user chooses (see *Choosing the first time*).
5. **None**: no active solution; the tree shows loose projects as today.

### Choosing the first time

When rule 4 applies, the Solution Explorer shows only a start page instead of the tree, until a
solution is chosen:

- A short text ("This folder contains several solutions.") and an **Open Solution…** button, which
  opens the same quick pick as Switch Solution….
- The Run & Search bar is hidden while no solution is chosen; there is nothing to start or filter yet.
- The language server waits and loads nothing. Build Solution and the NuGet manager open the same
  quick pick instead of failing.
- Implemented with VS Code's welcome view (`viewsWelcome`) and a context key
  `csharpSolutionExplorer.solutionChoicePending`, so it looks like VS Code's own start pages.

After the choice the usual tree appears and the choice is remembered, so the start page shows up
only once per workspace (again after a dev container rebuild, unless the `solution` setting names
the default).

### Remembering it

- Stored in `workspaceState` as a path **relative to the workspace folder** (plus the folder's index
  in a multi-root workspace), so it survives a dev container where the folder is mounted at another
  absolute path.
- `workspaceState` survives closing and reopening VS Code and restarting a dev container. It is lost
  when a dev container is **rebuilt**; then rule 2 (the setting in `.vscode/settings.json`) brings
  the repository's default back.
- Switch Solution never writes the setting; it changes only the personal choice.

### Switch Solution…

- A button in the Solution Explorer's title bar, the solution node's context menu and the command
  palette.
- A quick pick of `candidates()`, the active one marked, and **Browse…** to pick any `.sln`/`.slnx`
  file (for example one in an ignored folder).
- After a pick: remember it, refresh the tree, restart the language server with the new solution.
  Nothing else restarts.

### What each feature does with it

| Feature                     | New behaviour                                                                     |
| --------------------------- | --------------------------------------------------------------------------------- |
| Tree                        | one root: the active solution; no solution → loose projects as today              |
| Language server             | `auto`/`solution` mode loads the active solution; a switch restarts the server    |
| Build Solution              | builds the active solution, no question                                           |
| NuGet manager (no node)     | opens for the active solution, no question                                        |
| Test Explorer               | test projects of the active solution (no solution → all, as today)                |
| Startup picker, debug, New File, Properties, Add Reference | projects of the active solution (no solution → all) |
| Startup project             | remembered per solution; a switch restores that solution's startup project       |
| Build configuration         | unchanged (per workspace)                                                         |

### Settings

- New `csharpSolutionExplorer.solution` (string, workspace scope, default empty): the solution to
  use when nothing is remembered, relative to the workspace folder.
- `csharpSolutionExplorer.languageServer.solutionPath` is folded into it: read as a fallback for one
  or two releases, marked deprecated, then removed. The language server no longer has its own choice.
- `languageServer.loadMode` stays: `projects` and `openProjects` still ignore the solution.

### Multi-root workspaces

One active solution for the whole window, not one per folder (Visual Studio has one solution per
window too). Folders without any solution still show their loose projects, as today.

## Steps

1. `ActiveSolution` service with the resolution rules, `workspaceState` storage and unit tests.
2. Tree, start page, language server, Build Solution, NuGet manager and Switch Solution… use it;
   the `solution` setting; `languageServer.solutionPath` as fallback.
3. Test Explorer and the project pickers limited to the active solution; startup project per
   solution.

Each step is its own pull request with unit and integration tests.

## Decisions

- Several solutions and nothing remembered: a start page with **Open Solution…**, no automatic
  pick. Exactly one solution loads directly, like C# Dev Kit.
- The Test Explorer shows only the test projects of the active solution, like Visual Studio; a test
  project in no solution is not listed while a solution is active.
