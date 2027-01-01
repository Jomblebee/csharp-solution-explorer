import * as vscode from "vscode";
import { SolutionTreeDataProvider } from "../tree/solutionTreeDataProvider.js";
import {
  PackageReferenceTreeItem,
  ProjectReferenceTreeItem,
  ProjectTreeItem,
  SolutionExplorerTreeItem,
  SolutionTreeItem,
} from "../tree/treeItems.js";
import {
  ADJUST_NAMESPACES_COMMAND_ID,
  BUILD_PROJECT_COMMAND_ID,
  DELETE_COMMAND_ID,
  NEW_CLASS_COMMAND_ID,
  NEW_FOLDER_COMMAND_ID,
  NEW_INTERFACE_COMMAND_ID,
  NEW_RECORD_COMMAND_ID,
  NEW_ENUM_COMMAND_ID,
  NEW_STRUCT_COMMAND_ID,
  NEW_RAZOR_COMMAND_ID,
  NEW_FILE_COMMAND_ID,
  QUICK_ADD_COMMAND_ID,
  BUILD_SOLUTION_COMMAND_ID,
  NEW_SOLUTION_FOLDER_COMMAND_ID,
  OPEN_OPTIONS_COMMAND_ID,
  OPEN_PROJECT_FILE_COMMAND_ID,
  OPEN_PROJECT_PROPERTIES_COMMAND_ID,
  OPEN_SETTINGS_COMMAND_ID,
  OPEN_SOLUTION_FILE_COMMAND_ID,
  REFRESH_COMMAND_ID,
  RENAME_COMMAND_ID,
  RUN_PROJECT_COMMAND_ID,
  RUN_IN_EXTERNAL_TERMINAL_COMMAND_ID,
  SELECT_LAUNCH_PROFILE_COMMAND_ID,
  SELECT_STARTUP_PROJECT_COMMAND_ID,
  SELECT_BUILD_CONFIGURATION_COMMAND_ID,
  SET_STARTUP_PROJECT_COMMAND_ID,
  CLEAR_STARTUP_PROJECT_COMMAND_ID,
  ADD_EXISTING_PROJECT_COMMAND_ID,
  REMOVE_PROJECT_FROM_SOLUTION_COMMAND_ID,
  ADD_PROJECT_REFERENCE_COMMAND_ID,
  REMOVE_PROJECT_REFERENCE_COMMAND_ID,
  ADD_PACKAGE_REFERENCE_COMMAND_ID,
  REMOVE_PACKAGE_REFERENCE_COMMAND_ID,
  UPDATE_PACKAGE_REFERENCE_COMMAND_ID,
  UPDATE_PACKAGE_TO_LATEST_COMMAND_ID,
  OPEN_PACKAGE_MANAGER_COMMAND_ID,
  RESTORE_COMMAND_ID,
  CLEAN_COMMAND_ID,
  REBUILD_COMMAND_ID,
  TEST_COMMAND_ID,
  NEW_PROJECT_COMMAND_ID,
  REVEAL_IN_TREE_COMMAND_ID,
  COPY_COMMAND_ID,
  CUT_COMMAND_ID,
  PASTE_COMMAND_ID,
  OPEN_IN_TERMINAL_COMMAND_ID,
  REVEAL_IN_FINDER_COMMAND_ID,
  REVEAL_IN_EXPLORER_COMMAND_ID,
  REVEAL_IN_FILE_MANAGER_COMMAND_ID,
  COPY_PATH_COMMAND_ID,
} from "../types.js";
import {
  ExistingItemTarget,
  FsItem,
  NewItemTarget,
  TerminalTarget,
  withErrorHandling,
} from "../commandUtils.js";
import { registerNodeCommand } from "./nodeCommand.js";
import {
  newClass,
  newEnum,
  newFile,
  quickAdd,
  newFolder,
  newInterface,
  newRazor,
  newRecord,
  newStruct,
} from "./newItemCommands.js";
import { deleteItem, rename } from "./renameDeleteCommands.js";
import {
  addExistingProject,
  newProject,
  newSolutionFolder,
  removeProjectFromSolution,
} from "./solutionCommands.js";
import { addProjectReference, removeProjectReference } from "./referenceCommands.js";
import {
  addPackageReference,
  openPackageManager,
  removePackageReference,
  updatePackageReference,
  updatePackageToLatest,
} from "./packageCommands.js";
import {
  buildSolution,
  buildTarget,
  cleanTarget,
  rebuildTarget,
  restoreTarget,
  runProject,
  runProjectInExternalTerminal,
  testTarget,
} from "./buildCommands.js";
import {
  clearStartupProjectCommand,
  selectLaunchProfileCommand,
  selectStartupProjectCommand,
  setStartupProjectCommand,
} from "../launchProfiles/launchProfileCommands.js";
import { copyToClipboard, paste } from "./clipboardCommands.js";
import { adjustNamespacesCommand } from "./adjustNamespaces.js";
import { copyPathToClipboard, openInTerminal, revealInOS, revealInTree } from "./revealCommands.js";
import { OptionsPanel } from "../../options/optionsPanel.js";
import { selectBuildConfigurationCommand } from "../buildConfiguration/buildConfigurationStatusBar.js";
import { openProjectProperties } from "./propertiesCommands.js";

export function registerSolutionExplorerCommands(
  context: vscode.ExtensionContext,
  provider: SolutionTreeDataProvider,
  treeView: vscode.TreeView<SolutionExplorerTreeItem>,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(REFRESH_COMMAND_ID, () => provider.refresh()),
    registerNodeCommand(NEW_CLASS_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newClass(item, provider)),
    ),
    registerNodeCommand(NEW_INTERFACE_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newInterface(item, provider)),
    ),
    registerNodeCommand(NEW_RECORD_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newRecord(item, provider)),
    ),
    registerNodeCommand(NEW_ENUM_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newEnum(item, provider)),
    ),
    registerNodeCommand(NEW_STRUCT_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newStruct(item, provider)),
    ),
    registerNodeCommand(NEW_RAZOR_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newRazor(item, provider)),
    ),
    registerNodeCommand(NEW_FILE_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newFile(item, provider)),
    ),
    registerNodeCommand(NEW_FOLDER_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newFolder(item, provider)),
    ),
    registerNodeCommand(NEW_SOLUTION_FOLDER_COMMAND_ID, (item: NewItemTarget) =>
      withErrorHandling(() => newSolutionFolder(item, provider)),
    ),
    // Commands of the context menu are registered with registerNodeCommand, see there.
    // From a keybinding (F2, Delete) there is no clicked node: act on the tree's selection.
    registerNodeCommand(RENAME_COMMAND_ID, (item?: ExistingItemTarget) =>
      withErrorHandling(() => rename(item ?? treeView.selection[0], provider)),
    ),
    registerNodeCommand(DELETE_COMMAND_ID, (item?: ExistingItemTarget) =>
      withErrorHandling(() => deleteItem(item ?? treeView.selection[0], provider)),
    ),
    registerNodeCommand(QUICK_ADD_COMMAND_ID, (item?: unknown) =>
      withErrorHandling(() => quickAdd(item ?? treeView.selection[0], provider)),
    ),
    vscode.commands.registerCommand(BUILD_SOLUTION_COMMAND_ID, () => withErrorHandling(() => buildSolution())),
    registerNodeCommand(ADD_EXISTING_PROJECT_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => addExistingProject(item, provider)),
    ),
    registerNodeCommand(REMOVE_PROJECT_FROM_SOLUTION_COMMAND_ID, (item: ProjectTreeItem) =>
      withErrorHandling(() => removeProjectFromSolution(item, provider)),
    ),
    registerNodeCommand(ADD_PROJECT_REFERENCE_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => addProjectReference(item, provider)),
    ),
    registerNodeCommand(REMOVE_PROJECT_REFERENCE_COMMAND_ID, (item: ProjectReferenceTreeItem) =>
      withErrorHandling(() => removeProjectReference(item, provider)),
    ),
    registerNodeCommand(ADD_PACKAGE_REFERENCE_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => addPackageReference(item, provider)),
    ),
    registerNodeCommand(REMOVE_PACKAGE_REFERENCE_COMMAND_ID, (item: PackageReferenceTreeItem) =>
      withErrorHandling(() => removePackageReference(item, provider)),
    ),
    registerNodeCommand(UPDATE_PACKAGE_REFERENCE_COMMAND_ID, (item: PackageReferenceTreeItem) =>
      withErrorHandling(() => updatePackageReference(item, provider)),
    ),
    registerNodeCommand(UPDATE_PACKAGE_TO_LATEST_COMMAND_ID, (item: PackageReferenceTreeItem) =>
      withErrorHandling(() => updatePackageToLatest(item, provider)),
    ),
    vscode.commands.registerCommand(OPEN_PACKAGE_MANAGER_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => openPackageManager(item, provider, context)),
    ),
    registerNodeCommand(BUILD_PROJECT_COMMAND_ID, (item: ProjectTreeItem | SolutionTreeItem) => buildTarget(item)),
    registerNodeCommand(REBUILD_COMMAND_ID, (item: ProjectTreeItem | SolutionTreeItem) => rebuildTarget(item)),
    registerNodeCommand(TEST_COMMAND_ID, (item: ProjectTreeItem | SolutionTreeItem) => testTarget(item)),
    // Now reads the .csproj and launch settings, so failures must surface instead of rejecting.
    registerNodeCommand(RUN_PROJECT_COMMAND_ID, (item: ProjectTreeItem) =>
      withErrorHandling(() => runProject(item)),
    ),
    registerNodeCommand(RUN_IN_EXTERNAL_TERMINAL_COMMAND_ID, (item?: unknown) =>
      withErrorHandling(() => runProjectInExternalTerminal(item)),
    ),
    registerNodeCommand(SET_STARTUP_PROJECT_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => setStartupProjectCommand(item)),
    ),
    vscode.commands.registerCommand(CLEAR_STARTUP_PROJECT_COMMAND_ID, () => clearStartupProjectCommand()),
    registerNodeCommand(SELECT_LAUNCH_PROFILE_COMMAND_ID, (item?: unknown) =>
      withErrorHandling(() => selectLaunchProfileCommand(item)),
    ),
    vscode.commands.registerCommand(SELECT_BUILD_CONFIGURATION_COMMAND_ID, () =>
      withErrorHandling(() => selectBuildConfigurationCommand()),
    ),
    vscode.commands.registerCommand(SELECT_STARTUP_PROJECT_COMMAND_ID, () =>
      withErrorHandling(() => selectStartupProjectCommand()),
    ),
    registerNodeCommand(NEW_PROJECT_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => newProject(item, provider)),
    ),
    registerNodeCommand(RESTORE_COMMAND_ID, (item: ProjectTreeItem | SolutionTreeItem) => restoreTarget(item)),
    registerNodeCommand(CLEAN_COMMAND_ID, (item: ProjectTreeItem | SolutionTreeItem) => cleanTarget(item)),
    registerNodeCommand(OPEN_SOLUTION_FILE_COMMAND_ID, (item: SolutionTreeItem) =>
      vscode.window.showTextDocument(item.info.uri),
    ),
    registerNodeCommand(OPEN_PROJECT_FILE_COMMAND_ID, (item: ProjectTreeItem) =>
      vscode.window.showTextDocument(item.info.uri),
    ),
    vscode.commands.registerCommand(OPEN_SETTINGS_COMMAND_ID, () =>
      vscode.commands.executeCommand("workbench.action.openSettings", "@ext:jomblebee.jomblebee-csharp-solution-explorer"),
    ),
    vscode.commands.registerCommand(OPEN_OPTIONS_COMMAND_ID, () => OptionsPanel.createOrShow(context)),
    registerNodeCommand(OPEN_PROJECT_PROPERTIES_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => openProjectProperties(item, context)),
    ),
    vscode.commands.registerCommand(REVEAL_IN_TREE_COMMAND_ID, (uri?: vscode.Uri) =>
      withErrorHandling(() => revealInTree(uri, provider, treeView)),
    ),
    registerNodeCommand(COPY_COMMAND_ID, (item?: FsItem, items?: FsItem[]) =>
      copyToClipboard(item, items, "copy", treeView),
    ),
    registerNodeCommand(CUT_COMMAND_ID, (item?: FsItem, items?: FsItem[]) =>
      copyToClipboard(item, items, "cut", treeView),
    ),
    registerNodeCommand(ADJUST_NAMESPACES_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => adjustNamespacesCommand(item ?? treeView.selection[0])),
    ),
    registerNodeCommand(PASTE_COMMAND_ID, (item?: ExistingItemTarget) =>
      withErrorHandling(() => paste(item ?? treeView.selection[0], provider)),
    ),
    registerNodeCommand(OPEN_IN_TERMINAL_COMMAND_ID, (item: TerminalTarget) => openInTerminal(item)),
    // Three OS-specific ids share one handler so the menu label matches the platform
    // (Finder / File Explorer / file manager); the built-in command does the actual reveal.
    registerNodeCommand(REVEAL_IN_FINDER_COMMAND_ID, (item: unknown) => revealInOS(item)),
    registerNodeCommand(REVEAL_IN_EXPLORER_COMMAND_ID, (item: unknown) => revealInOS(item)),
    registerNodeCommand(REVEAL_IN_FILE_MANAGER_COMMAND_ID, (item: unknown) => revealInOS(item)),
    registerNodeCommand(COPY_PATH_COMMAND_ID, (item: unknown) =>
      withErrorHandling(() => copyPathToClipboard(item ?? treeView.selection[0])),
    ),
  );
}
