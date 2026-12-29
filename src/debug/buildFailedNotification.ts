// The notification after a failed build. Kept free of `vscode` so it can be unit-tested.

/**
 * Shows the notification and returns at once. A launch that waited for the answer would still be
 * running while the notification is open, and VS Code ignores the next F5 during that time.
 */
export function notifyBuildFailed(
  show: (message: string, ...items: string[]) => PromiseLike<string | undefined>,
  message: string,
  actions: Record<string, () => void>,
): void {
  void show(message, ...Object.keys(actions)).then((choice) => {
    if (choice !== undefined) {
      actions[choice]?.();
    }
  });
}
