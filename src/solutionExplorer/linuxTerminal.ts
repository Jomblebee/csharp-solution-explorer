// Which terminal opens the program's window on Linux, and how it takes a command. There is no common
// way: `x-terminal-emulator` exists on Debian and Ubuntu only, and `-e` does not work everywhere.
// No `vscode` import, so it stays unit-testable.

import * as path from "node:path";

type CommandArguments = (command: string[]) => string[];

const afterDashes: CommandArguments = (command) => ["--", ...command];
const afterX: CommandArguments = (command) => ["-x", ...command];
const afterE: CommandArguments = (command) => ["-e", ...command];
const bare: CommandArguments = (command) => command;

/** In the order they are tried: the system's own choice first, `xterm` last. */
const TERMINALS: ReadonlyMap<string, CommandArguments> = new Map([
  ["xdg-terminal-exec", bare],
  ["x-terminal-emulator", afterE],
  ["ptyxis", afterDashes],
  ["kgx", afterDashes],
  ["gnome-terminal", afterDashes],
  ["konsole", afterE],
  ["xfce4-terminal", afterX],
  ["mate-terminal", afterX],
  ["ghostty", afterE],
  ["kitty", bare],
  ["alacritty", afterE],
  ["wezterm", (command) => ["start", "--", ...command]],
  ["foot", bare],
  ["xterm", afterE],
]);

/** The terminal the user set, else the first one installed; undefined when there is none. */
export function pickLinuxTerminal(configured: string | undefined, isInstalled: (name: string) => boolean): string | undefined {
  return configured?.trim() || [...TERMINALS.keys()].find(isInstalled);
}

/** The arguments that make `terminal` run `command`. */
export function terminalArguments(terminal: string, command: string[]): string[] {
  return (TERMINALS.get(path.basename(terminal)) ?? afterE)(command);
}
