[← Documentation](README.md)

# Solution Explorer

The **C#** icon in the Activity Bar opens the Solution Explorer: the active solution with its
solution folders, projects, folders and files, as in Visual Studio.

- `.sln` and `.slnx` solutions, including nested solution folders. A workspace folder without a
  solution shows the projects that sit directly in it.
- Every project has a **Dependencies** node with frameworks, analyzers, packages and project
  references, see [Dependencies & NuGet](nuget.md).
- **File nesting** groups related files under their parent, as Visual Studio does:
  `appsettings.*.json`, `.xaml.cs`, `.Designer.cs`, and the companions of a `.razor` file.
  `csharpSolutionExplorer.fileNesting.enabled` turns it off.
- **Problem markers**: a project, solution folder or solution with errors below it turns red, with
  only warnings yellow, with the count in its tooltip, also while it is collapsed. A file such as
  `Index.razor` shows the problems of the files nested under it. Files and folders get VS Code's own
  markers; `problems.decorations.enabled` turns both off.
- **Opening files** works as in VS Code's Explorer: a click shows a preview and leaves the keyboard
  in the tree, a double click keeps the file open and moves to the editor.
- **Follows the editor**: the file of the active editor is selected in the tree and its parents are
  expanded (`csharpSolutionExplorer.autoReveal`). **Show in Solution Explorer** does it once, from
  the editor tab or the Command Palette.
- **Copy, cut and paste** files and folders between folders and projects; **drag and drop**
  projects between solution folders (`csharpSolutionExplorer.confirmMove` asks first).
- **Namespaces follow the folder**: after moving C# files the extension offers to change their namespace
  and the files that use them; [**Adjust Namespaces...**](commands.md#command-details) does it for a
  whole project or folder.
- The tree follows changes on disk on its own; **Refresh** in the title bar rereads everything.

## The active solution

Like Visual Studio, the extension works on one solution at a time: the Solution Explorer shows it,
the language server loads it, and Build Solution (Ctrl+Shift+B) and the NuGet manager use it.

- One solution in the folder: it opens right away.
- Several: the Solution Explorer shows a start page with **Open Solution…** until you choose one;
  the language server waits meanwhile.
- **Switch Solution…** (the ⇄ button in the view's title bar, the solution's context menu, or the
  command palette) changes it; **Browse…** in its list opens any `.sln`/`.slnx`, also one that
  [discovery hides](#hiding-solutions).
- The choice is remembered per workspace and survives reloads and dev container restarts. It is
  stored relative to the workspace folder, so a dev container that mounts the folder elsewhere
  finds it again.
- `csharpSolutionExplorer.solution` in the workspace's `.vscode/settings.json` names the
  repository's default (relative to the workspace folder, or absolute), used while nothing is remembered — after a fresh clone or a rebuilt dev
  container. Your own choice wins over it.
- The deprecated `csharpSolutionExplorer.languageServer.solutionPath` is still read while the new
  setting is empty.
- The Test Explorer, the startup project and debug pickers, Properties, New File and Add Project
  Reference offer the active solution's projects only; a project in no solution is not listed.
- Every solution keeps its own startup project; switching brings it back.
- Folders without any solution still show their projects directly, as before, and they stay in the
  pickers and the Test Explorer.

## Hiding solutions

The Solution Explorer lists the `.sln`/`.slnx` files it finds in the workspace, except those git ignores. Copies of the repository in ignored folders — git worktrees under `.claude/worktrees/`, an `artifacts/` folder full of old builds and backups — therefore do not show up at all.

- Git itself decides (`git check-ignore`), so `.gitignore` files at any depth, `!` exceptions, `.git/info/exclude` and your global excludes count exactly as for `git status`.
- A file git tracks is never hidden, even inside an ignored folder.
- Without git, outside a repository, or when the opened folder itself lies in an ignored part of a larger repository, nothing is filtered.
- A build that drops a generated solution into an ignored folder you do want to see: turn `csharpSolutionExplorer.solutionDiscovery.respectGitIgnore` off (per workspace if you like).
- After editing `.gitignore`, press **Refresh** in the Solution Explorer.

Anything else you do not want to see is hidden with `csharpSolutionExplorer.solutionDiscovery.exclude`, whether git ignores it or not:

```json
"csharpSolutionExplorer.solutionDiscovery.exclude": [
  "artifacts/**",
  "**/.claude/worktrees/**"
]
```

- Patterns are globs relative to the workspace folder: `artifacts/**` only hides the top-level `artifacts` folder, `**/artifacts/**` hides one at any depth.
- A folder name or path without a trailing `/**` hides everything below it as well, the way `files.exclude` does.
- Enabled entries of VS Code's own `files.exclude` are honoured too, and build output (`bin`, `obj`, also as `bin.<suffix>`/`obj.<suffix>`), `node_modules`, `.git` and `.vs` are always skipped. The tree itself also leaves out every folder whose name starts with a dot.
- The same exclusions apply wherever the extension scans the workspace: the tree, the solutions offered by Open Solution… and Switch Solution…, the Test Explorer's projects and the .NET SDK check. The tree refreshes as soon as the setting changes; the Test Explorer picks it up the next time it scans.

## More

Every command of the tree, with where it appears, is in [Commands](commands.md). The bar above the
tree, with the startup project, the build configuration and the file filter, is described in
[Run & Search bar](commands.md#run--search-bar).
