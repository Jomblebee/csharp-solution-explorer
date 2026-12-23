/** How a browser is driven; decides what F5 can do with it. */
export type BrowserFamily =
  /** Chrome, Edge, Brave, Vivaldi, Opera, Chromium: own window, close detection, C# breakpoints in WebAssembly. */
  | "chromium"
  /** Firefox and its relatives: like chromium, but only on this machine; see firefoxDebugging/. */
  | "firefox"
  /** Ladybird: like firefox. */
  | "ladybird"
  /** Any other program: started with the address in its everyday profile, so never ended by us. Safari: see safariWindow.ts. */
  | "other"
  /** The system's default browser: the address is handed over, nothing more is known. */
  | "external"
  /** The choice to open none. */
  | "none";

/** A browser F5 can start. */
export interface Browser {
  /** Stable: `default`, `none`, `chrome`, `edge`, `firefox`, … or `custom:<name>`. This is what a choice stores. */
  id: string;
  /** Shown to the user, e.g. "Google Chrome". */
  name: string;
  family: BrowserFamily;
  /**
   * The program to start. Absent for `external`, and for Chrome and Edge in a remote window, where
   * the browser is on the user's machine and VS Code's companion finds it.
   */
  executable?: string;
  /** Extra arguments of a custom entry; `{url}` stands for the address (appended when absent). */
  args?: string[];
}
