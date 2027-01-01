import * as vscode from "vscode";

/**
 * A refactoring can change many files (the usages), some not even open: saved, so that the next build
 * does not see the old names. `changedByIt` leaves out files with unsaved changes of their own, since
 * saving them would save the user's work in progress too; and with `files.refactoring.autoSave` off the
 * user wants to review refactorings before saving.
 */
export async function saveRefactoring(changedByIt: (doc: vscode.TextDocument) => boolean): Promise<void> {
  if (!vscode.workspace.getConfiguration("files").get<boolean>("refactoring.autoSave", true)) {
    return;
  }
  await Promise.all(
    vscode.workspace.textDocuments
      .filter((doc) => doc.uri.scheme === "file" && doc.isDirty && changedByIt(doc))
      .map((doc) => doc.save()),
  );
}
