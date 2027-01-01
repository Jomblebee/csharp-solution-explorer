[← Documentation](README.md)

# Commands

## Context menus and title bar

| Command                  | Available on                           |
| ------------------------ | -------------------------------------- |
| New Item ▶               | Project, Folder                        |
| — New Class…             | Project, Folder                        |
| — New Interface…         | Project, Folder                        |
| — New Record…            | Project, Folder                        |
| — New Enum…              | Project, Folder                        |
| — New Struct…            | Project, Folder                        |
| — New Razor Component…   | Project, Folder                        |
| — New File…              | Project, Folder                        |
| New Folder…              | Project, Folder                        |
| New Solution Folder…     | Solution, Solution Folder              |
| New Project…             | Solution, Solution Folder              |
| Add Existing Project…    | Solution, Solution Folder              |
| Add Project Reference…   | Project, Dependencies, Projects        |
| Remove (reference)       | Project reference                      |
| Add Package…             | Project, Dependencies, Packages        |
| Update Package…          | Package                                |
| Update to Latest Version | Outdated package                       |
| Remove Package           | Package                                |
| Manage NuGet Packages…   | Solution, Project, Dependencies, Packages, view title bar |
| Set as Startup Project   | Project                                |
| Select Launch Profile…   | Project                                |
| Build                    | Project, Solution                      |
| Rebuild                  | Project, Solution                      |
| Run Project              | Project                                |
| Run with Hot Reload      | Project, Run & Search bar, Command Palette |
| Run in External Terminal | Project                                |
| Test                     | Project, Solution                      |
| Restore                  | Project, Solution                      |
| Clean                    | Project, Solution                      |
| Copy / Cut               | Folder, File                           |
| Paste                    | Project, Folder                        |
| Adjust Namespaces...     | Project, Folder                        |
| Copy Path                | Solution, Project, Folder, File        |
| Rename…                  | Project, Solution Folder, Folder, File |
| Delete                   | Project, Solution Folder, Folder, File |
| Remove from Solution     | Project                                |
| Open in Editor           | Project, Solution node                 |
| Open in Terminal         | Solution, Project, Folder              |
| Reveal in Finder (macOS) / Reveal in File Explorer (Windows) / Open Containing Folder (Linux) | Solution, Project, Folder, File |
| Show in Solution Explorer| Editor tab, Command Palette            |
| Properties               | Project                                |
| Switch Solution…         | Solution, view title bar               |
| Refresh                  | View title bar                         |
| Options...               | View title bar, Command Palette        |
| Select Browser for F5    | Status bar (web startup project), Command Palette |
| Settings                 | View title bar, Command Palette        |
| Show Test Run Dashboard  | Command Palette                        |

## Command details

- **New Item submenu**: prompts for a name and creates the file in the target folder. The namespace is the project's `<RootNamespace>`, or the project name when the project file does not set one, followed by the folder path; characters C# does not allow there become `_` (`My-App/2024` gives `My_App._2024`). All templates are configurable — see [Settings](settings.md).
- **New Razor Component…**: enforces the Blazor convention that component names start with an uppercase letter.
- **New File…**: accepts any filename with extension and creates an empty file.
- **Quick Add…** (Shift+F2, first entry of the New Item submenu): one input creates the file and any missing folders, like Visual Studio's *Add New File*. `Models/Order.cs` or just `Order` gives a class (with the namespace of its folder), `IOrderRepository` an interface, `Pages/OrderList.razor` a component, any other extension an empty file, and `Dto/` only folders. It adds to the selected node (a file's own folder), else to the active editor's folder, else to the startup project.
- **Unique names**: a new or renamed Solution Folder or project cannot take a name its Solution Folder already has, ignoring case, since MSBuild would refuse the solution. In a `.sln` this covers folders and projects together, in a `.slnx` each kind for itself. The same applies to dragging.
- **Rename**: renaming a project renames its file and its folder, and updates the solution entry and the `<ProjectReference>` paths of the solution's projects. Only the file is renamed when the folder's name differs from the project's, or when the folder also holds something else, such as another project or a solution. Renaming a Solution Folder updates the solution file. Renaming a `.cs` file that declares a type of the same name (`OrderService.cs` → `OrderManager.cs`) asks, like Visual Studio, whether to rename the type and all its references too; the C# language server does that rename across the solution. Renaming a `.razor` file updates the component's usages and renames its nested files. The files a rename changes are saved, unless they had unsaved changes before or `files.refactoring.autoSave` is off. Open editors follow a renamed file, and the rename can be undone with Undo.
- **Delete**: moves files and folders to trash, a file with nested files together with them (the dialog names them); removes the project or Solution Folder entry from the solution file. Deleting a project moves its whole folder to the trash, but only the project file when the folder also holds something else: another project, a solution, a Git repository or a workspace folder. The dialog says which of the two happens. Deleting a plain folder always deletes everything in it; the dialog names projects, solutions and Git repositories in it. Entries of these projects stay in the solution.
- **Remove from Solution**: removes the project reference from the solution file without deleting files on disk.
- **New Project…**: scaffolds a new project from a `dotnet new` template (Console, Class Library, Web API, Blazor, test projects, and more), creates it in a folder next to the solution, and registers it in the `.sln`/`.slnx` file.
- **Build / Rebuild / Run / Test / Restore / Clean**: runs the matching `dotnet` command in a terminal. Build, Rebuild, Restore and Clean share the *Build* terminal, Test has its own; Ctrl+C in it stops the command, and starting another one stops the running one. Errors and warnings of Build, Rebuild and Test land in the [Error List](error-list.md) and VS Code's Problems panel — each build replaces the previous entries, a failed build opens the Error List as in Visual Studio, editing a file drops that file's build entries (the language server shows its live state), and a problem the language server reports as well (same line and code) is listed only once, like Visual Studio's *Build + IntelliSense* view. Run uses a normal shell terminal, since the program may read input. Build, Rebuild, Test, Restore, and Clean work on both project and solution nodes; Run is project-only. Build, Rebuild, Run, Test and Clean pass the build configuration chosen in the status bar (`-c "Debug"` by default; see [Debugging](debugging.md)). **Rebuild** uses `dotnet build --no-incremental` to force a full recompile. **Test** is the plain `dotnet test` transcript in a terminal; for per-test results, single-test runs, debugging and coverage use the [Test Explorer](test-explorer.md) in VS Code's Testing view instead.
- **Copy / Cut / Paste**: copies or moves files and folders on disk. Paste targets a folder or a project's root. Copy into a location that already has a file of that name appends a `… copy` suffix instead of overwriting; Cut moves the item and clears the clipboard. A file takes its [nested files](solution-explorer.md) along: copies get matching names (`Index copy.razor`, `Index copy.razor.cs`), and a move is refused when any of the names is taken.
- **Adjust Namespaces...**: lists the C# files below the project or folder whose namespace does not match their folder, and changes the ones you leave ticked. The language server does it, so `using`s and qualified names in other C# files follow; the extension does the same for `@using` lines and qualified names in Razor files. `<Using>` items in project files are not changed. Generated files, files with several namespaces and projects nested below are left out. After a cut and paste or a drag of C# files or Razor components, a message offers the same for the moved files. Files with unsaved changes of your own are updated but not saved.
- **Copy Path**: copies the item's absolute path on disk to the clipboard — the `.sln`/`.slnx` file for a solution, the `.csproj` for a project, the folder or file otherwise.
- **Open in Terminal**: opens an integrated terminal whose working directory is the solution folder, the project root, or the selected folder.
- **Reveal in Finder / Reveal in File Explorer / Open Containing Folder**: opens the selected item in the operating system's file manager (Finder on macOS, File Explorer on Windows, the default file manager on Linux). The menu shows the label of your platform only.
- **Run with Hot Reload**: runs the project with `dotnet watch`, so that saved changes reach the running program, without breakpoints — see [Debugging](debugging.md#hot-reload).
- **Run in External Terminal**: starts the project with `dotnet run` in an operating-system terminal window (in a remote window, or on Linux without a working terminal: in the integrated terminal), with no debugger attached — see [Debugging](debugging.md).
- **Switch Solution…**: changes the [active solution](solution-explorer.md#the-active-solution); **Refresh** re-reads the workspace, for example after editing `.gitignore`.
- **Show in Solution Explorer**: reveals and selects a file in the tree — from the editor tab's context menu or the Command Palette.
- **Open in Editor**: opens the raw `.sln`/`.slnx` (on a solution) or `.csproj` (on a project) file in the editor. The project's own `.csproj` is not listed as a child file — use this command to open it.
- **Properties**: opens the project's csproj properties, package metadata and launch profiles as an editor tab — see [Project Properties](project-properties.md).
- **Show Test Run Dashboard**: opens the live view of the current or last test run — progress, time
  estimate, failures and the slowest tests. It opens on its own when a run starts unless
  `csharpSolutionExplorer.testExplorer.dashboard` says otherwise; the command exists for reopening it
  after the tab was closed. See [Test Explorer](test-explorer.md).
- **Options...**: opens this extension's settings as an editor tab, grouped into cards with a User/Workspace switcher, search and per-setting reset. The gear icon next to it opens VS Code's built-in Settings editor instead — see [Settings](settings.md).

## Command Palette

Commands that matter mainly from the Command Palette (category *C# Solution Explorer* unless noted):

- **Debugging** (shown while `csharpSolutionExplorer.debug.enabled` is on, the first three also in the
  editor title bar) — see [Debugging](debugging.md):
  - **Debug Startup Project** (F5)
  - **Start Startup Project Without Debugging** (Ctrl+F5)
  - **Debug Startup Project in External Terminal**
- **Startup project and configuration**:
  - **Select Startup Project…**
  - **Clear Startup Project** (shown while a startup project is set)
  - **Select Build Configuration…**
  - **Run in External Terminal**, **Run with Hot Reload**: without a selected node they run the startup project
- **Debugger**:
  - **Set as Default Debugger**: writes a `launch.json` that puts this debugger first
  - **Show Debugger Logs**
  - **Clear Downloaded Debugger**: deletes the downloaded netcoredbg, so the next session fetches it again
- **Language server** (category *C# Language Server*) — see [C# Language Server](language-server.md#server-actions):
  - **Server Actions…**: the menu behind the `C#` status bar item
  - **Start Server**, **Stop Server**, **Restart Server**
  - **Show Server Logs**
  - **Open Server Cache Folder**, **Clear Server Cache**
- **Error List** — see [Error List](error-list.md):
  - **Show Error List**
  - **Go to Next Error in Error List** (Ctrl+Shift+F12), **Go to Previous Error in Error List**
- **Build Solution** (Ctrl+Shift+B): builds the active solution
- **Search Solution Explorer** (Ctrl+;): focuses the Run & Search bar's filter
- **Quick Add…** (Shift+F2)

## Keyboard shortcuts

The Visual Studio keys, in the Solution Explorer tree unless noted:

| Key | Does |
| --- | --- |
| F2 (macOS: Enter) | Rename the selected node |
| Delete (macOS: Cmd+Backspace) | Delete the selected node |
| Shift+F2 | Quick Add — also from the editor, next to the open file |
| Ctrl+; (macOS: Cmd+;) | Jump into the Run & Search bar's filter, from anywhere |
| Ctrl+Shift+B (macOS: Cmd+Shift+B) | Build Solution (the active solution), from anywhere. Without a `.sln`/`.slnx` it runs VS Code's own *Run Build Task*, as before. To keep VS Code's binding, remove this one in *Keyboard Shortcuts* |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy, cut, paste files and folders |
| F5 / Ctrl+F5 | Debug / start the startup project |
| Ctrl+Shift+F12 (macOS: Cmd+Shift+F12) | Go to the next entry of the [Error List](error-list.md), from anywhere. It takes the key from VS Code's *Peek Implementation*; to keep that, remove this one in *Keyboard Shortcuts* |

## Run & Search bar

A slim bar docked above the Solution Explorer (its own **Run & Search** view, so it can be collapsed
or moved like any view). It starts small; if VS Code shows it taller, drag the divider above the
Solution Explorer up once and VS Code keeps that height:

- **▶** debugs the startup project, the same as F5.
- **The flame** runs it with [Hot Reload](debugging.md#hot-reload), without breakpoints.
- **Startup project dropdown** switches the startup project directly: your favorites first (under a *Favorites* heading), then
  the current startup project if it is not a favorite, and **Choose project…** for the full picker
  with every project in the workspace.
- **The star** next to it adds the current startup project to the favorites or removes it. Favorites are
  kept per workspace; a favorite whose project file is gone is hidden until it comes back.
- **Build configuration dropdown**, which shares its value with the status bar item.
- **Launch profile dropdown** (second row) for the startup project: the `Project` profiles from
  `Properties/launchSettings.json`, **Default** (what the .NET SDK picks), **No launch profile**,
  unsupported profiles such as IIS Express greyed out, and **Edit profiles…** for the full picker
  with edit, duplicate, delete and new. It shares its value with the status bar item and follows
  changes to `launchSettings.json`.
- **Filter files** narrows the tree to files whose name contains the text (case-insensitive,
  extension included, like Visual Studio). The filtered tree arrives fully expanded in one step; above
  300 matches its folders stay collapsed until you type more. The solution is walked once when a
  search starts; further typing filters that snapshot in memory, and only source changes re-walk it —
  build output in `bin/` and `obj/` does not. **Esc**, the ✕ in the box or the ✕ in the Solution
  Explorer title bar (**Clear File Search**, also in the Command Palette) clear the filter, and the tree returns to how it was before the search.
- **Show Current File** clears an active filter and reveals the active editor's file in the tree once (a notification says so when the file belongs to no project); **Track Active Item**
  toggles `csharpSolutionExplorer.autoReveal`.

## Drag and drop

Projects can be dragged between Solution Folders (or to the solution root) directly in the tree. A confirmation dialog is shown before the move (`csharpSolutionExplorer.confirmMove`).
