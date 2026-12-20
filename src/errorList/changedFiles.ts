// The files git sees as changed (staged, unstaged, untracked), for the Error List's "Changed
// Documents" scope, as in Visual Studio. Read from VS Code's built-in git extension; without it (or
// with git turned off) the scope is simply empty.

import * as vscode from "vscode";

/** The slice of the git extension's API (`vscode.git`, version 1) this reads. */
interface GitChange {
  uri: vscode.Uri;
}
interface GitRepository {
  state: {
    workingTreeChanges: GitChange[];
    indexChanges: GitChange[];
    untrackedChanges?: GitChange[];
    onDidChange: vscode.Event<void>;
  };
}
interface GitApi {
  repositories: GitRepository[];
  onDidOpenRepository: vscode.Event<GitRepository>;
}

/** Calls `onChange` with the changed files' URIs now and whenever git's view of them changes. */
export function watchChangedFiles(onChange: (uris: string[]) => void): vscode.Disposable {
  const subscriptions: vscode.Disposable[] = [];
  let api: GitApi | undefined;
  const report = (): void => {
    const uris = new Set<string>();
    for (const repository of api?.repositories ?? []) {
      const { workingTreeChanges, indexChanges, untrackedChanges } = repository.state;
      for (const change of [...workingTreeChanges, ...indexChanges, ...(untrackedChanges ?? [])]) {
        uris.add(change.uri.toString());
      }
    }
    onChange([...uris]);
  };
  const watch = (repository: GitRepository): void => {
    subscriptions.push(repository.state.onDidChange(report));
  };
  void (async () => {
    try {
      const extension = vscode.extensions.getExtension<{ getAPI(version: 1): GitApi }>("vscode.git");
      api = (await extension?.activate())?.getAPI(1);
    } catch {
      api = undefined; // git turned off: the scope stays empty
    }
    if (!api) {
      return;
    }
    api.repositories.forEach(watch);
    subscriptions.push(
      api.onDidOpenRepository((repository) => {
        watch(repository);
        report();
      }),
    );
    report();
  })();
  return { dispose: () => subscriptions.forEach((subscription) => subscription.dispose()) };
}
