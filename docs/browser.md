[← Documentation](README.md)

# Browser

Which browser F5, Ctrl+F5 and [Run with Hot Reload](debugging.md#hot-reload) open for a web project. Whether one opens at all is the
`launchBrowser` value of the [launch profile](debugging.md); a Blazor WebAssembly project without a server
always opens one, since nothing runs without it. **No browser** (below) turns it off for all your projects.

## Choosing

Click the browser in the status bar (shown when the startup project is a web project) or run
**C# Solution Explorer: Select Browser for F5**. The list has **No browser**, the system's
default browser, the browsers found on this machine, and a switch for private windows. Each entry says what F5 can do with
it.

| Browser | Own window, closed with the program | C# breakpoints in Blazor WebAssembly |
| --- | --- | --- |
| Chrome, Edge, Brave, Vivaldi, Opera, Chromium | yes | yes |
| Firefox, Ladybird | yes | yes, but not from remote windows |
| Safari | a new window with your everyday logins, closed with the program | no |
| Other programs (Arc, …) | no: only opens the page | no |
| Default browser | no | no |

Without a choice, F5 takes Chrome, else Edge, else another installed Chromium browser, else the
default browser. If the chosen browser is gone, a message says so and the default browser is used.

The choice is a user setting (see [Settings](settings.md)), not part of `launchSettings.json`,
which the whole team shares.

## While the program runs

- The browser opens once the program answers, however long that takes. If its address is already in
  use, F5 says so before it starts the program. If nothing answers for 30 seconds, a message names the
  address it waits for; it should be the `applicationUrl` of the launch profile.
- Closing the last window of the browser stops the program (`browser.closeEndsDebugging`), and
  stopping the program closes the window. Pop-ups, reloads and further tabs do not count as closing.
- **Restart** builds and starts the program again and keeps the window. Chrome and its relatives
  reload the page, and so do Firefox and Ladybird when they debug WebAssembly; otherwise reload it there
  yourself. When debugging WebAssembly an empty page shows for a moment, until the debugger is there.
- The window has a profile of its own per workspace, kept between runs, so you stay signed in to your
  app and your everyday browser is not touched. With `browser.ownWindow` off the page opens in your everyday
  profile instead, and then neither side notices the other. Debugging WebAssembly always uses the own window.
- Safari has no profile of its own to offer. macOS asks once whether VS Code may control Safari; F5 then
  opens a new window and looks after that one only. Tabs you open in it yourself stay when the
  program is stopped. If you do not allow it, F5 only opens the page. You can change that in System
  Settings > Privacy & Security > Automation.
- A `serverReadyAction` in `launch.json` replaces all this. With a `preLaunchTask` or `postDebugTask`
  there, VS Code restarts the program itself: it runs the tasks, and the extension does not build.

## Blazor WebAssembly

F5 stops at C# breakpoints in the browser, start-up code included, in projects of their own and in
those with a server; there, breakpoints on the server work at the same time. This needs a Chromium browser, Firefox or Ladybird, and the
debug proxy of .NET 10 or earlier; a server must call `app.UseWebAssemblyDebugging()`. Without them
the app opens all the same and a message says what is missing. Ctrl+F5 runs without breakpoints.

In Firefox and Ladybird this is young, because Microsoft supports it only in Chromium browsers. Breakpoints
(also with a condition), stepping, variables and expressions in the top frame work; pausing at will, breakpoints in
JavaScript and the page's console do not. After you reload
the page, it takes a moment until breakpoints work again, so one in the first lines of the app can be missed. While such a run lasts, the browser accepts a debugger from programs
on your computer, in the window's own profile only.

The output of a project without a server appears in the Debug Console, whatever
`csharpSolutionExplorer.debug.f5Console` says.

## Your own browser

**Add a browser…** takes a program (on macOS also the `.app`), a name and optional arguments, in
which `{url}` stands for the address. The trash button of an entry removes it. In `settings.json`:

```json
"csharpSolutionExplorer.browser.custom": [
  { "name": "Firefox Nightly", "path": "/Applications/Firefox Nightly.app", "family": "firefox" }
]
```

`family` (`chromium`, `firefox`, `ladybird`, `other`) is guessed from the program's name when left
out. A program of the family `other`, or one whose arguments name a profile (`--user-data-dir`, `-P`, `-profile`), runs
in your everyday profile. F5 only opens the page there and never closes it, because your own tabs may be in it.
Only your user settings count here, so an opened repository cannot name a program for F5 to start.

## Remote windows

In a remote window (SSH, dev container, WSL) the browser runs on your computer, which cannot be
searched from there. The list offers the default browser, Chrome, Edge and your own entries, whose
paths mean your computer. Chrome, Edge and other Chromium browsers do everything described above.
Any other browser cannot be started from there: your default browser opens the page instead, and
closing it is not noticed. One program at a time can have the window; while it is open, the page
of a second program opens in your default browser. The same goes for VS Code in a web browser.

With port 5000 or 7000 in a dev container on a Mac, the browser may reach macOS' AirPlay receiver
("Access to localhost was denied") instead of your app. Use another port in the `applicationUrl`.
