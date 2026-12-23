/** A browser window F5 opened. */
export interface BrowserWindow {
  /** Resolves once the user closed the window; never when that cannot be noticed, nor after `close`. */
  readonly closedByUser: Promise<void>;
  /** Loads the page again after a restart of the program. Does nothing where the browser offers no way. */
  reload(): Promise<void>;
  /** Closes the window, giving the browser time to save its profile. Does nothing for a window that is not ours. */
  close(): Promise<void>;
}

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The start did not lead to a window of ours: another process took over, or the browser failed. */
export class WindowLostError extends Error {}
