[← Documentation](README.md)

# Error List

Visual Studio's Error List, as a tab in VS Code's panel next to Problems, Output and Terminal:
errors, warnings and messages as a table. Open it from the tab, with **C# Solution Explorer: Show
Error List** in the Command Palette, or let a failed build open it, as Visual Studio does.

| Column      | What it shows                                                                    |
| ----------- | -------------------------------------------------------------------------------- |
| (severity)  | Error, warning or message                                                        |
| Code        | The diagnostic code (CS0029, CA1822, IDE0059, …), linked to its help page        |
| Description | The message                                                                      |
| Project     | The project of the file, as the Solution Explorer shows it                       |
| File        | The file name; the full path is in its tooltip                                   |
| Line        | The line                                                                         |

More columns can be shown with a right-click on the header: **Category** (Compiler, Style, Naming,
Performance, Security, …, from the code), **Path** (the file's folder in the workspace), **Column**
(the column in the line) and **Tool** (the language server that reported the entry, or MSBuild for a
build entry). Code, Project, File and Line can be hidden there too.

The tab's badge counts the errors.

## Toolbar

- **Scope**: *Entire Solution*, *Open Documents*, *Current Project* (the project of the active
  editor's file), *Current Document* or *Changed Documents* (the files git sees as changed, staged
  or new), as in Visual Studio.
- **Errors / Warnings / Messages**: show or hide each severity; each button shows how many entries
  of that severity the scope, the search and the column filters leave. Messages are infos and hints
  (the editor's faint dots, such as IDE0059 or CA1822), which VS Code's Problems panel leaves out.
- **Build + IntelliSense / Build Only / IntelliSense Only**: where the entries come from.
  - *Build + IntelliSense* (the default): the last build's errors and warnings for every file, and
    the C# language server's live results; a problem both report is listed once, and editing a
    file replaces its build entries with the live ones.
  - *Build Only*: everything the last build reported, also what the language server reports too.
  - *IntelliSense Only*: only the language server's live results.
- **Search Error List**: filters all columns as you type.

## Table

- **Sort** by a column with a click on its header; a second click sorts descending, a third goes back
  to Visual Studio's order (errors, warnings, messages; then project, file and line). **Shift+click**
  adds a column to the sort (the header numbers them: ▲1, ▲2) or turns it around; a third Shift+click
  takes it out again.
- **Group** with a right-click on the header › *Group By*: by Severity, Code, Project, File, Category
  or Tool. Each group's row names it, counts its entries and folds with a click.
- **Show or hide columns** with a right-click on the header › *Columns*.
- **Filter** Code, Project and File by their values with the funnel in the header, as in Visual
  Studio's column filters; **Clear filters** in the toolbar shows everything again.
- **Resize** a column by dragging the right border of its header; a double click on the border sets
  it back. Description takes the room the other columns leave.
- **Go to the location** with a double click or Enter.
- **Next and previous entry**: **Ctrl+Shift+F12** (as in Visual Studio) opens the entry after the
  selected one, in the order the list shows; **C# Solution Explorer: Go to Previous Error in Error
  List** goes back. Both go round at the ends.
- **Select** with a click, Ctrl+click, Shift+click, the arrow keys or Ctrl+A; **Ctrl+C** copies the
  selected rows as Visual Studio does (the visible columns separated by tabs, under a header row); **F1**
  opens the help page of the selected entry.

The scope, the toggles, the search, the sort, the column filters, the columns shown, their widths,
the grouping and the folded groups are kept across reloads; the source is kept per workspace.

## Right-click on a row

- **Go To Location**, **Copy**, **Show Error Help**.
- **Quick Fix…**: the language server's fixes for the entry's location (the editor's light bulb),
  to pick one and apply it without going to the file first.
- **Suppress › In Source**: puts `#pragma warning disable` and `restore` around the line, as Visual
  Studio does. The C# language server writes them, with the rule's title as a comment; when it
  offers no suppression (a build entry of a file it has not loaded yet, or Microsoft's C# extension
  serving the files), the extension writes the two lines itself.
- **Suppress › In Suppression File**: adds a `[assembly: SuppressMessage(...)]` attribute to the
  project's `GlobalSuppressions.cs`. Only the language server can write it, since it names the
  symbol the warning is on, and it offers it for analyzer rules (CA…, IDE…), not for compiler
  warnings (CS…).
- **Set Severity › None / Silent / Suggestion / Warning / Error**: writes the rule's severity to
  `.editorconfig`, as Visual Studio does, through the language server.

Suppress and Set Severity are offered for warnings and messages that have a code, in C# files;
errors cannot be suppressed. The edits are left unsaved, as with any code action.

## Where the entries come from

The build's entries come from the extension's own builds (the tree's Build, Rebuild and Test, F5's
pre-build and test runs), with `csharpSolutionExplorer.build.showProblems` on (the default); see
[Commands](commands.md). The live ones come from the C# language server; with
`csharpSolutionExplorer.languageServer.diagnosticsScope` on `fullSolution` (the default) it reports
every file of the solution, not only the open ones. Entries of other languages (a broken
`appsettings.json`, for example) are listed too, under the project of their file.

The idea of an Error List of its own came from comparing with
[Shinobi .NET Studio](https://github.com/hempe/vscode-dot-studio) by hempe; no code was taken from it.
