import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pickLinuxTerminal, terminalArguments } from "../../src/solutionExplorer/linuxTerminal.js";

const having = (...installed: string[]) => (name: string): boolean => installed.includes(name);

describe("pickLinuxTerminal", () => {
  it("takes the terminal the user set, even one that is not there, so that the message can name it", () => {
    assert.equal(pickLinuxTerminal("/opt/my-terminal", having("xterm")), "/opt/my-terminal");
  });

  it("asks the system for its default terminal first", () => {
    assert.equal(pickLinuxTerminal(undefined, having("ptyxis", "x-terminal-emulator", "xdg-terminal-exec")), "xdg-terminal-exec");
    assert.equal(pickLinuxTerminal("  ", having("xterm", "x-terminal-emulator")), "x-terminal-emulator");
  });

  it("finds a known terminal where neither is there, as on Fedora", () => {
    assert.equal(pickLinuxTerminal(undefined, having("ptyxis")), "ptyxis");
    assert.equal(pickLinuxTerminal(undefined, having("konsole", "xterm")), "konsole");
  });

  it("finds nothing on a machine without a terminal", () => {
    assert.equal(pickLinuxTerminal(undefined, having()), undefined);
  });
});

describe("terminalArguments", () => {
  const run = ["bash", "-c", "echo 'a b'"];

  it("hands the command over the way each terminal takes it", () => {
    assert.deepEqual(terminalArguments("xdg-terminal-exec", run), run);
    assert.deepEqual(terminalArguments("ptyxis", run), ["--", ...run]);
    assert.deepEqual(terminalArguments("/usr/bin/gnome-terminal", run), ["--", ...run]);
    assert.deepEqual(terminalArguments("xfce4-terminal", run), ["-x", ...run]);
    assert.deepEqual(terminalArguments("wezterm", run), ["start", "--", ...run]);
  });

  it("uses -e for all others, as xterm does", () => {
    assert.deepEqual(terminalArguments("x-terminal-emulator", run), ["-e", ...run]);
    assert.deepEqual(terminalArguments("/opt/my-terminal", run), ["-e", ...run]);
  });
});
