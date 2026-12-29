import * as path from "node:path";
import * as vscode from "vscode";
import { makeNonce } from "../../shared/webviewHtml.js";
import { existsSync } from "node:fs";
import {
  getStartupFavorites,
  getStartupProjectFsPath,
  getActiveProfileName,
  NO_PROFILE,
  onDidChangeLaunchProfileState,
  onDidChangeStartupFavorites,
  setActiveProfileName,
  setStartupFavorites,
  setStartupProject,
} from "../launchProfiles/launchProfileState.js";
import { buildStartupChoices, StartupChoice, toggleFavorite } from "../launchProfiles/startupChoices.js";
import {
  buildProfileChoices,
  DEFAULT_PROFILE_VALUE,
  EDIT_PROFILES_VALUE,
  NO_PROFILE_VALUE,
  ProfileChoices,
  ProfilePin,
} from "../launchProfiles/profileChoices.js";
import { readLaunchSettings } from "../launchProfiles/launchSettingsIo.js";
import { isRunnableProfile } from "../parsers/launchSettingsReader.js";
import { promptForStartupProject } from "../workspaceProjects.js";
import {
  SEARCH_EXPAND_LIMIT,
  SolutionFileSearchStatus,
  SolutionTreeDataProvider,
} from "../tree/solutionTreeDataProvider.js";
import { SolutionExplorerTreeItem } from "../tree/treeItems.js";
import { REVEAL_IN_TREE_COMMAND_ID, RUN_WITH_HOT_RELOAD_COMMAND_ID, SELECT_LAUNCH_PROFILE_COMMAND_ID } from "../types.js";
import {
  getBuildConfiguration,
  onDidChangeBuildConfiguration,
  setBuildConfiguration,
} from "../buildConfiguration/buildConfigurationState.js";
import { mergeBuildConfigurations } from "../buildConfiguration/buildConfigurations.js";
import { readDeclaredConfigurations } from "../buildConfiguration/buildConfigurationStatusBar.js";

/**
 * Two slim rows docked above the Solution Explorer that recreate Visual Studio's common toolbar and
 * its search-in-explorer: the top row carries ▶ Start, Run with Hot Reload and the build-configuration dropdown, the one
 * below the file filter box plus the two VS-style navigation icons — show the current file and track
 * the active item. The filter live-filters the tree below (only files whose name contains the text
 * stay, with the folders that lead to them revealed) — exactly how VS's own Solution Explorer search
 * behaves, without a second panel.
 */

/** The single toolbar/search view id (contributed first in the activity-bar container). */
export const RUN_CONTROLS_VIEW_ID = "csharpSolutionExplorer.runControlsView";
/** Clears an active file filter (title-bar ✕ and the bar's own ✕/Esc). */
export const CLEAR_FILE_SEARCH_COMMAND_ID = "csharpSolutionExplorer.search.clear";
/** Puts the cursor into the bar's filter input (Ctrl+;). */
export const FOCUS_FILE_SEARCH_COMMAND_ID = "csharpSolutionExplorer.search.focus";
/** Context key set while the file filter is active; drives the title-bar clear button. */
export const SEARCH_ACTIVE_CONTEXT_KEY = "csharpSolutionExplorer.searchActive";
/** The extension's own F5 path — debugs the startup project (VS Code's own start when the bundled debugger is off). */
const START_DEBUG_COMMAND = "csharpSolutionExplorer.debug.start";

export function registerRunControls(
  context: vscode.ExtensionContext,
  provider: SolutionTreeDataProvider,
  treeView: vscode.TreeView<SolutionExplorerTreeItem>,
): void {
  function applyFilter(text: string): void {
    provider.setSearchFilter(text);
    if (!text.trim()) {
      bar.setFilter("");
    }
  }

  const bar = new RunAndSearchViewProvider(
    (text) => applyFilter(text),
    // Like Visual Studio's "Sync with Active Document": drop an active filter first, otherwise a file
    // the filter hides could not be shown.
    () => {
      applyFilter("");
      void vscode.commands.executeCommand(REVEAL_IN_TREE_COMMAND_ID);
    },
  );
  const subscriptions = context.subscriptions;

  subscriptions.push(
    vscode.window.registerWebviewViewProvider(RUN_CONTROLS_VIEW_ID, bar, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand(CLEAR_FILE_SEARCH_COMMAND_ID, () => applyFilter("")),
    // Ctrl+; as in Visual Studio: jump into the Solution Explorer's search box.
    vscode.commands.registerCommand(FOCUS_FILE_SEARCH_COMMAND_ID, async () => {
      await vscode.commands.executeCommand(`${RUN_CONTROLS_VIEW_ID}.focus`);
      bar.focusFilter();
    }),
  );

  // Search/filter status → the tree's message line and the searchActive context key.
  const onSearchStatus = (status: SolutionFileSearchStatus): void => {
    void vscode.commands.executeCommand("setContext", SEARCH_ACTIVE_CONTEXT_KEY, status.query !== "");
    if (status.state === "cleared") {
      // The search used its own item ids, so the normal tree comes back as it was before the search.
      treeView.message = undefined;
      return;
    }
    if (status.state === "building") {
      treeView.message = "Searching files…";
      return;
    }
    // ready
    treeView.message =
      status.matchCount === 0
        ? `No files match "${status.query}".`
        : status.matchCount > SEARCH_EXPAND_LIMIT
          ? `${status.matchCount} files match — type more to narrow it down; folders stay collapsed.`
          : undefined;
    if (!status.query) {
      bar.setFilter("");
    }
  };
  provider.onDidChangeSearchStatus(onSearchStatus, undefined, subscriptions);

  // Recompute the dropdown whenever the startup project (its <Configurations>) or the persisted
  // choice changes; the view renders whatever the host reports.
  const refreshState = (): void => void pushState(bar);
  onDidChangeLaunchProfileState(refreshState, undefined, subscriptions);
  onDidChangeBuildConfiguration(refreshState, undefined, subscriptions);
  onDidChangeStartupFavorites(refreshState, undefined, subscriptions);
  // The profile dropdown mirrors launchSettings.json, which can change in an editor or on disk.
  const launchSettingsWatcher = vscode.workspace.createFileSystemWatcher("**/Properties/launchSettings.json");
  subscriptions.push(
    launchSettingsWatcher,
    launchSettingsWatcher.onDidChange(refreshState),
    launchSettingsWatcher.onDidCreate(refreshState),
    launchSettingsWatcher.onDidDelete(refreshState),
  );

  // Re-sync the toggle when autoReveal changes anywhere outside the bar (Settings editor, Options
  // panel, the bar's own write in setAutoRevealSetting) — the view never assumes its own state.
  subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("csharpSolutionExplorer.autoReveal")) {
        void pushState(bar);
      }
    }),
  );
}

/** Reads the current selection's declared configurations and pushes the full control state. */
async function pushState(bar: RunAndSearchViewProvider): Promise<void> {
  const startup = getStartupProjectFsPath();
  bar.update({
    configurations: mergeBuildConfigurations(await readDeclaredConfigurations()),
    current: getBuildConfiguration(),
    startupChoices: buildStartupChoices(getStartupFavorites(), startup, existsSync),
    startupIsFavorite: startup !== undefined && getStartupFavorites().includes(startup),
    profiles: startup ? await readProfileChoices(startup) : undefined,
    autoReveal: vscode.workspace.getConfiguration("csharpSolutionExplorer").get<boolean>("autoReveal", true),
  });
}

/** The startup project's launch-profile dropdown; a missing or broken launchSettings.json lists none. */
async function readProfileChoices(startup: string): Promise<ProfileChoices> {
  const pinned = getActiveProfileName(startup);
  const pin: ProfilePin =
    pinned === undefined ? { kind: "default" } : pinned === NO_PROFILE ? { kind: "none" } : { kind: "named", name: pinned };
  let profiles: { name: string; runnable: boolean }[] = [];
  try {
    const settings = await readLaunchSettings(vscode.Uri.file(path.dirname(startup)));
    profiles = settings.profiles.map((p) => ({ name: p.name, runnable: isRunnableProfile(p) }));
  } catch {
    // no profiles to offer; Default / No launch profile still work
  }
  return buildProfileChoices(profiles, pin);
}

/** Applies a profile dropdown value to the startup project. */
function applyProfileChoice(value: string): void {
  const startup = getStartupProjectFsPath();
  if (!startup || value.startsWith("unsupported:")) {
    return;
  }
  if (value === EDIT_PROFILES_VALUE) {
    void vscode.commands.executeCommand(SELECT_LAUNCH_PROFILE_COMMAND_ID);
    return;
  }
  setActiveProfileName(
    startup,
    value === DEFAULT_PROFILE_VALUE ? undefined : value === NO_PROFILE_VALUE ? NO_PROFILE : value,
  );
}

/**
 * Writes the bar's Track Active Item toggle into the existing autoReveal setting (User scope, like
 * VS keeps its own track-active option in the user options) so the two share one state. The caller
 * re-syncs the bar afterwards; external changes (Settings editor, Options panel) come back through
 * the config-change listener.
 */
async function setAutoRevealSetting(value: boolean): Promise<void> {
  await vscode.workspace
    .getConfiguration("csharpSolutionExplorer")
    .update("autoReveal", value, vscode.ConfigurationTarget.Global);
}

interface RunAndSearchState {
  configurations: string[];
  current: string;
  /** The startup dropdown: favorites plus the current startup project. */
  startupChoices: StartupChoice[];
  /** Whether the current startup project is a favorite (fills the star). */
  startupIsFavorite: boolean;
  /** The startup project's launch-profile dropdown (undefined without a startup project). */
  profiles?: ProfileChoices;
  /** Track Active Item state (mirrors the autoReveal setting). */
  autoReveal: boolean;
}

/**
 * The bar itself: row one has ▶ (starts the startup project under the debugger), the flame (runs it with Hot Reload) and the
 * build-configuration select; row two the file filter box and the two VS-style icons — Show Current
 * File (one-shot reveal in the tree) and Track Active Item (auto-reveal toggle). Extension ↔ view
 * messaging in both directions; the host is always the source of truth.
 */
class RunAndSearchViewProvider implements vscode.WebviewViewProvider {
  private webviewView: vscode.WebviewView | undefined;
  /** Set when Ctrl+; arrives before the view exists; the view's "ready" message delivers it. */
  private focusFilterWhenReady = false;

  constructor(
    private readonly onFilterText: (text: string) => void,
    private readonly onRevealActive: () => void,
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.webviewView = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [],
    };
    webviewView.webview.html = buildRunAndSearchHtml();
    webviewView.webview.onDidReceiveMessage(
      (message: { type?: string; value?: string | boolean }) => {
        if (message.type === "start") {
          void vscode.commands.executeCommand(START_DEBUG_COMMAND);
        } else if (message.type === "hotReload") {
          void vscode.commands.executeCommand(RUN_WITH_HOT_RELOAD_COMMAND_ID);
        } else if (message.type === "startup" && typeof message.value === "string") {
          setStartupProject(message.value);
        } else if (message.type === "chooseStartup") {
          // The full picker sets the startup project itself; re-push either way so a dismissed
          // picker puts the dropdown back on the current project.
          void promptForStartupProject().finally(() => pushState(this));
        } else if (message.type === "profile" && typeof message.value === "string") {
          applyProfileChoice(message.value);
          // "Edit profiles…" and no-op values change no state, so put the dropdown back explicitly.
          void pushState(this);
        } else if (message.type === "toggleFavorite") {
          const startup = getStartupProjectFsPath();
          if (startup) {
            setStartupFavorites(toggleFavorite(getStartupFavorites(), startup));
          }
        } else if (message.type === "config" && typeof message.value === "string") {
          setBuildConfiguration(message.value);
        } else if (message.type === "filter" && typeof message.value === "string") {
          this.onFilterText(message.value);
        } else if (message.type === "ready") {
          if (this.focusFilterWhenReady) {
            this.focusFilterWhenReady = false;
            void webviewView.webview.postMessage({ type: "focusFilter" });
          }
        } else if (message.type === "revealActive") {
          this.onRevealActive();
        } else if (message.type === "setAutoReveal" && typeof message.value === "boolean") {
          void setAutoRevealSetting(message.value).finally(() => pushState(this));
        }
      },
    );
    void pushState(this);
  }

  /** Host → view full-state push (configurations, startup choices, toggles). */
  update(state: RunAndSearchState): void {
    this.webviewView?.webview.postMessage({ type: "state", ...state });
  }

  /** Host → view: clear the filter input (after Esc/✕/title-bar clear). */
  /** Host → view: put the cursor into the filter input (Ctrl+;), once the view's script runs. */
  focusFilter(): void {
    if (this.webviewView) {
      void this.webviewView.webview.postMessage({ type: "focusFilter" });
    } else {
      this.focusFilterWhenReady = true;
    }
  }

  setFilter(text: string): void {
    this.webviewView?.webview.postMessage({ type: "filterText", text });
  }
}

function buildRunAndSearchHtml(): string {
  const nonce = makeNonce();
  const csp = [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
  ].join("; ");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">
  /* Three aligned rows: a fixed icon column on the left, then equally tall fields. The rows are
     centred vertically because VS Code never makes a view body shorter than 120 px. */
  html,
  body {
    height: 100%;
  }
  body {
    --row-height: 24px;
    margin: 0;
    padding: 4px 8px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    background: transparent;
    color: var(--vscode-foreground);
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .lead {
    flex: 0 0 22px;
    height: var(--row-height);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--vscode-icon-foreground);
    opacity: 0.85;
  }
  button.lead,
  .iconBtn {
    padding: 0;
    border: none;
    border-radius: 3px;
    background: transparent;
    cursor: pointer;
    opacity: 1;
  }
  button.lead:hover,
  .iconBtn:hover {
    background: var(--vscode-toolbar-hoverBackground);
  }
  #start {
    color: var(--vscode-debugIcon-startForeground, #89d185);
  }
  #hotReload {
    color: var(--vscode-charts-orange, #d18616);
  }
  .field {
    position: relative;
    display: flex;
    align-items: center;
    min-width: 0;
    height: var(--row-height);
    box-sizing: border-box;
    border: 1px solid var(--vscode-input-border, var(--vscode-dropdown-border, transparent));
    border-radius: 2px;
    background: var(--vscode-input-background);
  }
  .field:hover {
    border-color: var(--vscode-inputOption-hoverBackground, var(--vscode-focusBorder));
  }
  .field:focus-within {
    border-color: var(--vscode-focusBorder);
  }
  .field.grow {
    flex: 1 1 100px;
  }
  .field.fixed {
    flex: 0 1 auto;
  }
  /* A narrow side bar: the build configuration gets a row of its own, so the startup project stays readable. */
  @media (max-width: 270px) {
    .row {
      flex-wrap: wrap;
      row-gap: 5px;
    }
    .row .grow {
      flex-basis: 50px;
    }
    .field.fixed {
      flex: 1 0 calc(100% - 26px);
      margin-left: 26px;
    }
  }
  select,
  input {
    min-width: 0;
    height: 100%;
    margin: 0;
    border: none;
    background: transparent;
    color: var(--vscode-input-foreground);
    font: inherit;
    outline: none;
  }
  select {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    padding: 0 20px 0 6px;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  select:disabled {
    cursor: default;
    opacity: 0.6;
  }
  option,
  optgroup {
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
  }
  .chevron {
    position: absolute;
    right: 4px;
    pointer-events: none;
    color: var(--vscode-icon-foreground);
  }
  input {
    flex: 1 1 auto;
    padding: 0 6px;
  }
  input::placeholder {
    color: var(--vscode-input-placeholderForeground);
  }
  .iconBtn {
    flex: 0 0 auto;
    width: 22px;
    height: 22px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--vscode-icon-foreground);
  }
  #clearFilter {
    width: 18px;
    height: 18px;
    margin-right: 2px;
  }
  #clearFilter[hidden] {
    display: none;
  }
  /* An SVG star rather than ★/☆: those glyphs are missing from many editor fonts (tofu boxes). */
  #favorite svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.2;
    stroke-linejoin: round;
  }
  #favorite.on {
    color: var(--vscode-charts-yellow, #e2c08d);
  }
  #favorite.on svg {
    fill: currentColor;
  }
  #favorite:disabled {
    opacity: 0.4;
    cursor: default;
  }
  #trackActive.on {
    color: var(--vscode-inputOption-activeForeground, var(--vscode-icon-foreground));
    background: var(--vscode-inputOption-activeBackground, var(--vscode-toolbar-hoverBackground));
    outline: 1px solid var(--vscode-inputOption-activeBorder, transparent);
    outline-offset: -1px;
  }
</style>
</head>
<body>
  <div class="row">
    <button id="start" class="lead" title="Start (debug the startup project)" aria-label="Start">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.3v11.4c0 .4.4.6.7.4l8.6-5.7c.3-.2.3-.6 0-.8L5.2 1.9c-.3-.2-.7 0-.7.4z"/></svg>
    </button>
    <button id="hotReload" class="lead" title="Run with Hot Reload (no breakpoints)" aria-label="Run with Hot Reload">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M8.6 1.5c.4 2.6-1 3.7-2.2 5C5.3 5.9 5.2 4.9 5.3 4.2 3.8 5.4 3 7.3 3 9.3c0 3 2.2 5.2 5 5.2s5-2.2 5-5.2c0-3.3-2.2-5.9-4.4-7.8z"/></svg>
    </button>
    <span class="field grow">
      <select id="startup" aria-label="Startup project"></select>
      <svg class="chevron" width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.1 5.6a.5.5 0 0 1 .7 0L8 9.8l4.2-4.2a.5.5 0 1 1 .7.7l-4.5 4.6a.5.5 0 0 1-.8 0L3.1 6.3a.5.5 0 0 1 0-.7z"/></svg>
    </span>
    <button id="favorite" class="iconBtn" aria-pressed="false" title="Add to favorite startup projects" aria-label="Favorite startup project">
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,1.6 9.9,5.8 14.5,6.3 11.1,9.4 12,13.9 8,11.6 4,13.9 4.9,9.4 1.5,6.3 6.1,5.8"/></svg>
    </button>
    <span class="field fixed">
      <select id="config" aria-label="Build configuration"></select>
      <svg class="chevron" width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.1 5.6a.5.5 0 0 1 .7 0L8 9.8l4.2-4.2a.5.5 0 1 1 .7.7l-4.5 4.6a.5.5 0 0 1-.8 0L3.1 6.3a.5.5 0 0 1 0-.7z"/></svg>
    </span>
  </div>
  <div class="row">
    <span class="lead" title="Launch profile" aria-hidden="true">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><path d="M9.5 2.5c2-1 4-1 4-1s0 2-1 4L8 10 6 8z"/><path d="M6 8 3.5 7.5 5 5.5h3M8 10l.5 2.5 2-1.5V8"/><path d="M4.5 11.5c-1 .5-1.5 2-1.5 2s1.5-.5 2-1.5"/></svg>
    </span>
    <span class="field grow">
      <select id="profile" aria-label="Launch profile"></select>
      <svg class="chevron" width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.1 5.6a.5.5 0 0 1 .7 0L8 9.8l4.2-4.2a.5.5 0 1 1 .7.7l-4.5 4.6a.5.5 0 0 1-.8 0L3.1 6.3a.5.5 0 0 1 0-.7z"/></svg>
    </span>
  </div>
  <div class="row">
    <span class="lead" title="Filter files" aria-hidden="true">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="9.5" cy="6.5" r="4"/><path d="M6.6 9.4 2 14" stroke-linecap="round"/></svg>
    </span>
    <span class="field grow">
      <input id="filter" type="text" placeholder="Filter files" aria-label="Filter files" spellcheck="false" autocomplete="off" />
      <button id="clearFilter" class="iconBtn" title="Clear search (Esc)" aria-label="Clear search" hidden>
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
      </button>
    </span>
    <button id="revealActive" class="iconBtn" title="Show Current File in Solution Explorer" aria-label="Show Current File in Solution Explorer">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M8.58594 1.00098C8.98394 1.00098 9.36646 1.15943 9.64746 1.44043L12.5605 4.35352C12.8415 4.63552 13.001 5.01704 13.001 5.41504V13.001C13.001 14.106 12.106 15.001 11.001 15.001H5.00098C3.89599 15.001 3.00098 14.106 3.00098 13.001V6.00098H4.00098V13.001C4.00098 13.553 4.44899 14.001 5.00098 14.001H11.001C11.553 14.001 12.001 13.553 12.001 13.001V6.00098H9.50098C8.67299 6.00096 8.00098 5.32897 8.00098 4.50098V2.00098C7.99198 1.97699 7.98265 1.9527 7.97266 1.92871C7.89674 1.74704 7.78717 1.5812 7.64746 1.44238L7.20605 1.00098H8.58594ZM9 4.5C9 4.776 9.224 5 9.5 5H11.793L9 2.20703V4.5Z"/><path d="M4.5 0C4.63299 0 4.75952 0.0534683 4.85352 0.147461L6.85352 2.14746C6.90042 2.19336 6.93789 2.24775 6.96289 2.30859C6.98789 2.36959 7.00097 2.43498 7.00098 2.50098C7.00098 2.56698 6.98789 2.63236 6.96289 2.69336C6.93789 2.75323 6.90043 2.80956 6.85352 2.85547L4.85352 4.85547C4.75956 4.94917 4.63278 5.00195 4.5 5.00195C4.36722 5.00195 4.24044 4.94917 4.14648 4.85547C4.05248 4.76147 3.99902 4.63398 3.99902 4.50098C3.99903 4.36799 4.05249 4.24146 4.14648 4.14746L5.29297 3.00098H2.5C2.10201 3.00098 1.72045 3.15944 1.43945 3.44043C1.15846 3.72242 1.00001 4.10298 1 4.50098V5.50098C1 5.63398 0.947516 5.76147 0.853516 5.85547C0.759563 5.94817 0.632774 6.00098 0.5 6.00098C0.367225 6.00098 0.240437 5.94917 0.146484 5.85547C0.0534844 5.76147 0 5.63398 0 5.50098V4.50098C6.17892e-06 3.83799 0.263427 3.20239 0.732422 2.7334C1.20142 2.26441 1.83701 2.00098 2.5 2.00098H5.29297L4.14648 0.855469C4.05248 0.761469 3.99902 0.633977 3.99902 0.500977C3.99903 0.367985 4.05249 0.241455 4.14648 0.147461C4.24048 0.0534683 4.36701 0 4.5 0Z"/></svg>
    </button>
    <button id="trackActive" class="iconBtn" aria-pressed="false" aria-label="Track Active Item in Solution Explorer">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M14 3.5V6.5C14 6.78 13.78 7 13.5 7H10.5C10.22 7 9.99999 6.78 9.99999 6.5C9.99999 6.22 10.22 6 10.5 6H12.58C11.78 4.17 10.01 3 7.99999 3C5.77999 3 3.79999 4.5 3.18999 6.64C3.12999 6.86 2.92999 7 2.70999 7C2.65999 7 2.61999 7 2.56999 6.98C2.29999 6.9 2.14999 6.63 2.22999 6.36C2.95999 3.79 5.32999 2 7.99999 2C10.05 2 11.91 3.02 13 4.69V3.5C13 3.22 13.22 3 13.5 3C13.78 3 14 3.22 14 3.5ZM13.42 9.02C13.16 8.95 12.88 9.1 12.8 9.37C12.19 11.51 10.22 13.01 7.98999 13.01C5.97999 13.01 4.20999 11.84 3.40999 10.01H5.48999C5.76999 10.01 5.98999 9.79 5.98999 9.51C5.98999 9.23 5.76999 9.01 5.48999 9.01H2.48999C2.20999 9.01 1.98999 9.23 1.98999 9.51V12.51C1.98999 12.79 2.20999 13.01 2.48999 13.01C2.76999 13.01 2.98999 12.79 2.98999 12.51V11.32C4.07999 12.98 5.93999 14.01 7.98999 14.01C10.66 14.01 13.03 12.22 13.76 9.65C13.84 9.38 13.68 9.11 13.41 9.03L13.42 9.02Z"/></svg>
    </button>
  </div>
<script nonce="${nonce}">
  (() => {
    const vscode = acquireVsCodeApi();
    const start = document.getElementById("start");
    const startup = document.getElementById("startup");
    const favorite = document.getElementById("favorite");
    const CHOOSE = "__choose__";
    let currentStartup = "";
    const config = document.getElementById("config");
    const filter = document.getElementById("filter");
    const clearFilter = document.getElementById("clearFilter");
    const revealActive = document.getElementById("revealActive");
    const trackActive = document.getElementById("trackActive");
    const profile = document.getElementById("profile");
    let currentProfile = "";
    profile.addEventListener("change", () => {
      const value = profile.value;
      profile.value = currentProfile; // the host re-pushes the real state
      vscode.postMessage({ type: "profile", value: value });
    });
    function renderProfiles(choices) {
      profile.innerHTML = "";
      if (!choices) {
        const option = document.createElement("option");
        option.textContent = "No startup project";
        option.disabled = true;
        option.selected = true;
        profile.appendChild(option);
        profile.disabled = true;
        currentProfile = "";
        return;
      }
      profile.disabled = false;
      for (const item of choices.options) {
        const option = document.createElement("option");
        option.value = item.value;
        option.textContent = item.label;
        option.disabled = !!item.disabled;
        option.selected = item.value === choices.selected;
        profile.appendChild(option);
      }
      currentProfile = choices.selected;
      profile.title = "Launch profile: " + (profile.options[profile.selectedIndex] || {}).textContent;
    }
    const DEBOUNCE_MS = 120;
    let timer;

    start.addEventListener("click", () => vscode.postMessage({ type: "start" }));
    document.getElementById("hotReload").addEventListener("click", () => vscode.postMessage({ type: "hotReload" }));
    config.addEventListener("change", () => vscode.postMessage({ type: "config", value: config.value }));
    startup.addEventListener("change", () => {
      if (startup.value === CHOOSE) {
        startup.value = currentStartup; // the host re-pushes once the picker closes
        vscode.postMessage({ type: "chooseStartup" });
      } else {
        vscode.postMessage({ type: "startup", value: startup.value });
      }
    });
    favorite.addEventListener("click", () => vscode.postMessage({ type: "toggleFavorite" }));

    function addOption(parent, value, text, opts) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      option.disabled = !!(opts && opts.disabled);
      option.selected = !!(opts && opts.selected);
      parent.appendChild(option);
    }
    function renderStartup(choices, isFavorite) {
      startup.innerHTML = "";
      const current = choices.find((c) => c.current);
      currentStartup = current ? current.fsPath : "";
      if (!current) {
        addOption(startup, "", "Startup project not set", { disabled: true, selected: true });
      }
      // Favorites under their own heading instead of a star glyph the editor font may lack.
      const favorites = choices.filter((c) => c.favorite);
      if (favorites.length > 0) {
        const group = document.createElement("optgroup");
        group.label = "Favorites";
        for (const choice of favorites) {
          addOption(group, choice.fsPath, choice.name, { selected: choice.current });
        }
        startup.appendChild(group);
      }
      for (const choice of choices.filter((c) => !c.favorite)) {
        addOption(startup, choice.fsPath, choice.name, { selected: true });
      }
      addOption(startup, CHOOSE, "Choose project\u2026");
      startup.title = current ? current.fsPath : "No startup project selected";
      favorite.disabled = !current;
      favorite.classList.toggle("on", !!isFavorite);
      favorite.setAttribute("aria-pressed", isFavorite ? "true" : "false");
      favorite.title = isFavorite ? "Remove from favorite startup projects" : "Add to favorite startup projects";
    }

    function setTrack(on) {
      trackActive.classList.toggle("on", on);
      trackActive.setAttribute("aria-pressed", on ? "true" : "false");
      trackActive.title = on
        ? "Stop Tracking Active Item in Solution Explorer"
        : "Track Active Item in Solution Explorer";
    }
    revealActive.addEventListener("click", () => vscode.postMessage({ type: "revealActive" }));
    trackActive.addEventListener("click", () => {
      const next = trackActive.getAttribute("aria-pressed") !== "true";
      setTrack(next);
      vscode.postMessage({ type: "setAutoReveal", value: next });
    });
    setTrack(false);

    function setFilterValue(text) {
      filter.value = text || "";
      clearFilter.hidden = filter.value === "";
    }
    function reportFilter() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => vscode.postMessage({ type: "filter", value: filter.value }), DEBOUNCE_MS);
    }
    function clearInput() {
      setFilterValue("");
      if (timer) clearTimeout(timer);
      vscode.postMessage({ type: "filter", value: "" });
      filter.focus();
    }
    filter.addEventListener("input", () => {
      clearFilter.hidden = filter.value === "";
      reportFilter();
    });
    filter.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        clearInput();
      }
    });
    clearFilter.addEventListener("click", clearInput);

    window.addEventListener("message", (event) => {
      const message = event.data;
      if (!message) return;
      if (message.type === "state") {
        config.innerHTML = "";
        for (const name of message.configurations || []) {
          const option = document.createElement("option");
          option.value = name;
          option.textContent = name;
          option.selected = name === message.current;
          config.appendChild(option);
        }
        renderStartup(message.startupChoices || [], message.startupIsFavorite === true);
        renderProfiles(message.profiles);
        setTrack(message.autoReveal === true);
      } else if (message.type === "filterText") {
        setFilterValue(message.text || "");
      } else if (message.type === "focusFilter") {
        filter.focus();
        filter.select();
      }
    });
    vscode.postMessage({ type: "ready" });
  })();
</script>
</body>
</html>`;
}
