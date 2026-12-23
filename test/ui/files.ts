// The files of a test's workspace: what changed since a snapshot, and putting the snapshot back.
// Every path is checked to lie in the workspace, and the workspace to be a copy below .vscode-test/ui/.

import assert from "node:assert";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import * as path from "node:path";
import { waitFor } from "./cdp.js";
import { rmSync, writeFileSync } from "../shared/lockedFiles.js";

/** Relative path (with "/") to content; a folder ends in "/" and has no content. */
export type Snapshot = Map<string, string>;

/** Expected changes: the new content of a file, "" for a new folder, or null for a removed entry. */
export type Changes = Record<string, string | null>;

/** Evens out differences a comparison is not about. */
export type Normalize = (name: string, content: string) => string;

/** Build output and editor state, which no test is about. */
const IGNORED = new Set(["bin", "obj", ".vs", ".vscode", ".packages"]);

export class Workspace {
  constructor(
    readonly root: string,
    boundary: string,
  ) {
    assert.ok(root.startsWith(boundary + path.sep), `${root} is not below ${boundary}`);
  }

  path(relative: string): string {
    const full = path.resolve(this.root, relative);
    assert.ok(full.startsWith(this.root + path.sep), `${relative} leaves the test workspace`);
    return full;
  }

  read(relative: string): string {
    return readFileSync(this.path(relative), "utf8");
  }

  exists(relative: string): boolean {
    return existsSync(this.path(relative));
  }

  write(relative: string, content: string): void {
    mkdirSync(path.dirname(this.path(relative)), { recursive: true });
    writeFileSync(this.path(relative), content);
  }

  snapshot(): Snapshot {
    const result: Snapshot = new Map();
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        if (IGNORED.has(entry)) {
          continue;
        }
        const full = path.join(dir, entry);
        const relative = path.relative(this.root, full).split(path.sep).join("/");
        if (statSync(full).isDirectory()) {
          result.set(`${relative}/`, "");
          walk(full);
        } else {
          result.set(relative, readFileSync(full, "utf8"));
        }
      }
    };
    walk(this.root);
    return result;
  }

  changes(since: Snapshot): Changes {
    const now = this.snapshot();
    const result: Changes = {};
    for (const [name, content] of now) {
      if (since.get(name) !== content) {
        result[name] = content;
      }
    }
    for (const name of since.keys()) {
      if (!now.has(name)) {
        result[name] = null;
      }
    }
    return result;
  }

  /** Waits until exactly these changes, and no others, happened since the snapshot. */
  async expectChanges(since: Snapshot, expected: Changes, options: { timeout?: number; normalize?: Normalize } = {}): Promise<void> {
    const normalize = options.normalize ?? ((_name: string, content: string) => content);
    const normalized = (changes: Changes): Changes =>
      Object.fromEntries(
        Object.entries(changes)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, content]) => [name, content === null ? null : normalize(name, content)]),
      );
    try {
      await waitFor(
        "the expected file changes",
        async () => JSON.stringify(normalized(this.changes(since))) === JSON.stringify(normalized(expected)),
        options.timeout,
      );
    } catch {
      assert.deepStrictEqual(normalized(this.changes(since)), normalized(expected));
    }
  }

  /** Waits until this file differs from the snapshot, for checks that then look at it closer. */
  async changed(since: Snapshot, relative: string, timeout?: number): Promise<void> {
    await waitFor(
      `${relative} to change`,
      async () => {
        // Empty is a file caught in the middle of being written.
        const now = this.read(relative);
        return now !== "" && now !== since.get(relative);
      },
      timeout,
    );
  }

  restore(snapshot: Snapshot): void {
    // Deepest first, so a folder is empty when its turn comes.
    for (const [name, content] of Object.entries(this.changes(snapshot)).reverse()) {
      if (content !== null && !snapshot.has(name)) {
        rmSync(this.path(name), { recursive: true, force: true });
      }
    }
    for (const [name, content] of snapshot) {
      if (name.endsWith("/")) {
        mkdirSync(this.path(name), { recursive: true });
      } else if (!this.exists(name) || this.read(name) !== content) {
        this.write(name, content);
      }
    }
  }
}

/** `text` with the one occurrence of `search` replaced; fails when there is none or more than one. */
export function replaced(text: string, search: string, replacement: string): string {
  assert.strictEqual(text.split(search).length, 2, `expected exactly one ${JSON.stringify(search)}`);
  return text.replace(search, () => replacement);
}
