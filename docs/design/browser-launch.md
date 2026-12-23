# Browser launch and Blazor WebAssembly on F5 (design)

Goal: the Visual Studio feeling. F5 (and Ctrl+F5) opens the chosen browser; closing the window ends the
program; stopping the program closes the window; Blazor WebAssembly stops at C# breakpoints.
No proprietary parts, no new runtime dependency.

## What the user sees

- A status bar item next to the launch profile shows the browser; a click opens a picker with the
  browsers found on this machine, "No browser", "Default browser", "Add a browser…" and "Private window".
- `csharpSolutionExplorer.browser.default` (id), `browser.custom` (`{ name, path, args, family? }[]`),
  `browser.privateWindow` (off), `browser.closeEndsDebugging` (on), `browser.ownWindow` (on: a window with
  a profile of its own, kept between runs so logins survive). User settings, `machine-overridable`; never launchSettings.json,
  which is shared with the team and has no field for it.
- Whether a browser opens at all stays `launchBrowser` of the launch profile. A WebAssembly project
  always opens one, since nothing runs without it.

## Facts (measured on macOS or read in the source)

- Chrome, Edge and Firefox keep running on macOS after their last window is closed. Process exit is
  the signal on Windows and Linux only.
- VS Code's js-debug debugs WebAssembly through `inspectUri` and Microsoft's proxy in the app's own
  NuGet packages (.NET 10 and earlier). .NET 11 templates have no proxy any more and .NET 12 removes it.
- In a remote window js-debug's own `ui` launch ignores `inspectUri`. But `js-debug-companion.launchAndAttach`
  (MIT, runs on the user's machine) starts a Chromium browser there and relays its CDP to a WebSocket
  we offer (`proxyUri` host:port plus `path`, through a VS Code tunnel).
- F5 starts in the external terminal by default, where we cannot see "Now listening on".

## Design

1. `catalog.ts` (pure) lists browsers per OS; `browserSettings.ts` reads the choice; `browserPicker.ts` the UI.
2. `BrowserWindow` = a started browser: `onClosed`, `close()`. Implementations:
   - Chromium, local: child process with `--remote-debugging-pipe` and our own `--user-data-dir`;
     closed = no `page` target left (then `Browser.close`) or process exit.
   - Chromium, remote: the companion plus our WebSocket relay; the same CDP logic on top.
   - Firefox, Ladybird: child process with its own profile; closed = process exit, on macOS
     also "no normal window left" from one long-lived `osascript` (JXA `CGWindowListCopyWindowInfo`,
     needs no permission), after a window was seen once.
   - Safari: AppleScript opens a new window and looks after that one only; macOS asks for permission once.
     It has no profile of its own, so tabs the user opens there stay.
   - Other programs, and entries whose arguments name a profile: only started, never ended and
     not watched, since they show the user's everyday tabs.
   - external: `openExternal`, no close detection.
   Never end a process we did not start with a profile of ours. An exit within 3 s is a launcher handing over, not a close.
3. `browserCoordinator.ts`: waits until the address answers (TCP on the profile's `applicationUrl`; in the internal console
   also "Now listening on"), opens the window, ties both lifetimes. No loops; a debugger restart keeps
   the window and reloads it.
4. WebAssembly: standalone → run the project's own dev server (`ComputeRunArguments`), no netcoredbg;
   hosted → netcoredbg as today. Then a `chrome` session with `inspectUri`, when `/_framework/debug/ws-proxy` exists.
   js-debug gets the browser's WebSocket address inside `inspectUri`. Its path is a secret, because
   every local program can reach the port; `/json/version`, which js-debug asks first, does not name it.
   What remains: the address is in the debug configuration (readable by other extensions) and in the request to the
   project's own server, which may log it; a program of the same user that reads it there can control that browser window.
   Without it: open the browser and say once why C# breakpoints in the browser do not work.
5. WebAssembly in Firefox and Ladybird, local windows only (`firefoxDebugging/`): js-debug cannot debug them, so a small debug
   adapter of our own speaks Firefox's remote debugging protocol. Microsoft's proxy from the project's own
   package translates for .NET; it has a Firefox mode up to .NET 10. `browserBridge.ts` sits between proxy and
   browser and gives every page a connection of its own, because the proxy mixes up the pages of one connection. Requests go
   strictly one after another, because the proxy is not thread-safe. `ladybirdTranslator.ts` evens out Ladybird's
   differences. Safari offers no interface for this.
   The debugging port listens on this computer only, and only for a profile of ours, but any local program can connect to it
   while such a run lasts.
