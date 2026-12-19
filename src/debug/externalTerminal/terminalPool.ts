// A small pool of named terminals, so a repeated debug run reuses the console it used last time
// instead of leaving a new one behind on every start. Mirrors what VS Code's own DAP `runInTerminal`
// does: reuse a free terminal with the same title, create a new one only when none is free — the
// terminal itself stays open after the session ends, so the last run's output is still readable.
//
// Pure — no `vscode` import, only the `PoolTerminal` slice of the API it actually calls — so the
// reuse logic stays unit-testable (the tests run under plain `node --test` and cannot load `vscode`).

/** The slice of `vscode.Terminal` the pool needs. */
export interface PoolTerminal {
  dispose(): void;
}

interface Entry<T> {
  name: string;
  terminal: T;
  /** True while a debug session owns this terminal; only a free terminal may be reused. */
  busy: boolean;
}

export class TerminalPool<T extends PoolTerminal> {
  // An array rather than a `Map` keyed by name: two concurrent sessions of the *same* project are
  // legitimate, and the second one must get its own terminal rather than hijack the running one — so
  // a name can map to several entries.
  private entries: Entry<T>[] = [];

  /** The free terminal named `name`, marked busy — or a newly created one when there is none. */
  acquire(name: string, create: () => T): T {
    const free = this.entries.find((entry) => entry.name === name && !entry.busy);
    if (free) {
      free.busy = true;
      return free.terminal;
    }
    const terminal = create();
    this.entries.push({ name, terminal, busy: true });
    return terminal;
  }

  /**
   * Hands the terminal named `name` back for reuse. Takes a name rather than the terminal itself
   * because the release signal is the debug session ending, and a session only carries the name.
   * Tolerates `undefined` and unknown names: most debug sessions own no pooled terminal at all.
   */
  release(name: string | undefined): void {
    const busy = this.entries.find((entry) => entry.name === name && entry.busy);
    if (busy) {
      busy.busy = false;
    }
  }

  /** Drops a terminal the user closed by hand — reusing a closed terminal would silently do nothing. */
  forget(terminal: T): void {
    this.entries = this.entries.filter((entry) => entry.terminal !== terminal);
  }

  /** Closes every pooled terminal (extension deactivation). */
  dispose(): void {
    const entries = this.entries;
    this.entries = [];
    for (const entry of entries) {
      entry.terminal.dispose();
    }
  }
}
