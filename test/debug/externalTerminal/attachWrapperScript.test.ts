import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AttachSpawnRequest,
  buildPosixWrapperScript,
  buildWindowsWrapperScript,
} from "../../../src/debug/externalTerminal/attachWrapperScript.js";

const req = (overrides: Partial<AttachSpawnRequest> = {}): AttachSpawnRequest => ({
  cwd: "/repo/src/Web",
  program: "/repo/src/Web/bin/Debug/net10.0/Web.dll",
  args: [],
  env: {},
  pidFilePath: "/tmp/cse-attach-abc/pid.txt",
  pauseOnExit: true,
  ...overrides,
});

describe("buildPosixWrapperScript", () => {
  it("cds, execs dotnet in the background, and writes the pidfile from $!", () => {
    const script = buildPosixWrapperScript(req());
    const lines = script.split("\n");
    assert.equal(lines[0], "#!/bin/bash");
    assert.equal(lines[1], "cd '/repo/src/Web'");
    assert.ok(script.includes("'dotnet' 'exec' '/repo/src/Web/bin/Debug/net10.0/Web.dll' 2>&3 3>&- < /dev/tty &\n"));
    assert.ok(script.includes("\npid=$!\n"));
    assert.ok(script.includes("echo $pid > '/tmp/cse-attach-abc/pid.txt'\n"));
    assert.ok(script.includes("\nwait $pid\n"));
  });

  it("puts the start-up hook in front of those of the launch profile and the shell", () => {
    const script = buildPosixWrapperScript(req({ startupHook: "/ext it's/hook.dll", env: { DOTNET_STARTUP_HOOKS: "/own.dll" } }));
    const line = `export DOTNET_STARTUP_HOOKS='/ext it'\\''s/hook.dll'"\${DOTNET_STARTUP_HOOKS:+:$DOTNET_STARTUP_HOOKS}"\n`;
    assert.ok(script.includes(line));
    // After the profile's variables, which it extends, and before the program starts.
    assert.ok(script.indexOf("='/own.dll'") < script.indexOf(line));
    assert.ok(script.indexOf(line) < script.indexOf("'dotnet'"));
    assert.ok(!buildPosixWrapperScript(req()).includes("DOTNET_STARTUP_HOOKS"));
  });

  it("drops env entries whose name isn't a valid shell identifier", () => {
    const script = buildPosixWrapperScript(
      req({ env: { "A; touch pwned": "x", GOOD_NAME: "kept" } }),
    );
    assert.ok(!script.includes("touch pwned"));
    assert.ok(script.includes("export GOOD_NAME='kept'"));
  });

  it("redirects the background process's stdin from /dev/tty so interactive reads work", () => {
    // Without `< /dev/tty`, a non-interactive shell sends a background job's stdin to /dev/null,
    // making Console.ReadKey throw "console input has been redirected" inside a real terminal.
    const script = buildPosixWrapperScript(req());
    assert.ok(script.includes("< /dev/tty &\n"));
    assert.ok(!script.includes("< /dev/null"));
  });

  it("never joins the background statement with `;` (bash syntax error after `&`)", () => {
    const script = buildPosixWrapperScript(req());
    assert.ok(!script.includes("&;"));
  });

  it("quotes args and env values containing spaces or quotes", () => {
    const script = buildPosixWrapperScript(
      req({ args: ["hello world", "it's fine"], env: { GREETING: "hi there" } }),
    );
    assert.ok(script.includes("export GREETING='hi there'"));
    assert.ok(script.includes("'hello world'"));
    assert.ok(script.includes("'it'\\''s fine'"));
  });

  it("reports the exit code without waiting for a keypress when pauseOnExit is false", () => {
    const script = buildPosixWrapperScript(req({ pauseOnExit: false }));
    // An integrated terminal keeps the output on screen anyway, and a script parked at `read` would
    // hold the terminal busy forever — nothing could ever hand it back for reuse.
    assert.ok(!script.includes("read -r _"));
    assert.ok(script.trimEnd().endsWith('echo "Process exited (exit code $status)."'));
  });
});

// Runs the script for real, with a stand-in for `dotnet`. Tests have no terminal, hence /dev/null.
describe("buildPosixWrapperScript, run by bash", { skip: process.platform === "win32" }, () => {
  const run = (dotnet: string): { status: number | null; stdout: string; stderr: string; pidFile: string } => {
    const bin = mkdtempSync(path.join(os.tmpdir(), "cse-bin-"));
    const dir = mkdtempSync(path.join(os.tmpdir(), "cse-attach-"));
    try {
      writeFileSync(path.join(bin, "dotnet"), `#!/bin/bash\n${dotnet}\n`, { mode: 0o755 });
      const script = buildPosixWrapperScript(
        req({ cwd: bin, env: { PATH: `${bin}:/usr/bin:/bin` }, pidFilePath: path.join(dir, "pid.txt") }),
      ).replace("< /dev/tty", "< /dev/null");
      const { status, stdout, stderr } = spawnSync("bash", ["-c", script], { input: "\n", encoding: "utf8" });
      return { status, stdout, stderr, pidFile: readFileSync(path.join(dir, "pid.txt"), "utf8") };
    } finally {
      rmSync(bin, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("keeps the pid file of a program that ends at once, for the extension to read", () => {
    assert.match(run("exit 0").pidFile, /^\d+\n$/);
  });

  for (const [end, status] of [
    ["exit 0", 0],
    ["exit 5", 5],
    ["kill -ABRT $$", 134],
    ["kill -SEGV $$", 139],
  ] as const) {
    it(`reports and pauses after \`${end}\`, showing only the program's own output`, () => {
      const result = run(`echo out; echo err >&2; ${end}`);
      assert.equal(result.stdout, `out\n\nProcess exited (exit code ${status}). Press Enter to close this terminal.\n`);
      assert.equal(result.stderr, "err\n");
    });
  }

  for (const [signal, status] of [
    ["HUP", 129],
    ["INT", 130],
    ["KILL", 137],
    ["TERM", 143],
  ] as const) {
    it(`ends silently and at once after SIG${signal}`, () => {
      // A background job of a script starts with SIGINT ignored, so the stand-in cannot send that one.
      const result = run(signal === "INT" ? `exit ${status}` : `kill -${signal} $$`);
      assert.deepEqual([result.status, result.stdout, result.stderr], [status, "", ""]);
    });
  }
});

describe("buildWindowsWrapperScript", () => {
  it("sets the working directory and starts dotnet via Start-Process -PassThru", () => {
    const script = buildWindowsWrapperScript(req());
    assert.ok(script.startsWith("Set-Location -LiteralPath '/repo/src/Web'\r\n"));
    assert.ok(script.includes("Start-Process -FilePath 'dotnet' -ArgumentList @("));
    assert.ok(script.includes("-PassThru -NoNewWindow"));
    assert.ok(script.includes("$p.Id | Out-File -FilePath '/tmp/cse-attach-abc/pid.txt' -Encoding ascii\r\n"));
    assert.ok(script.includes("Wait-Process -Id $p.Id\r\n"));
  });

  it("leaves the temp directory to the extension, which may not have read the pid yet", () => {
    assert.ok(!buildWindowsWrapperScript(req()).includes("Remove-Item"));
  });

  it("puts the start-up hook in front of those of the launch profile and the shell", () => {
    const script = buildWindowsWrapperScript(req({ startupHook: "C:\\it's\\hook.dll", env: { DOTNET_STARTUP_HOOKS: "C:\\own.dll" } }));
    const line = `$env:DOTNET_STARTUP_HOOKS = 'C:\\it''s\\hook.dll' + $(if ($env:DOTNET_STARTUP_HOOKS) { ";$env:DOTNET_STARTUP_HOOKS" })\r\n`;
    assert.ok(script.includes(line));
    assert.ok(script.indexOf("= 'C:\\own.dll'") < script.indexOf(line));
    assert.ok(script.indexOf(line) < script.indexOf("Start-Process"));
    assert.ok(!buildWindowsWrapperScript(req()).includes("DOTNET_STARTUP_HOOKS"));
  });

  it("drops env entries whose name isn't a valid PowerShell variable name", () => {
    const script = buildWindowsWrapperScript(
      req({ env: { "A; Remove-Item C:\\": "x", GOOD_NAME: "kept" } }),
    );
    assert.ok(!script.includes("Remove-Item C:\\"));
    assert.ok(script.includes("$env:GOOD_NAME = 'kept'"));
  });

  it("pre-quotes each argument for Win32 command-line rules before the PowerShell array", () => {
    const script = buildWindowsWrapperScript(req({ args: ["hello world"] }));
    assert.ok(script.includes(String.raw`'"hello world"'`));
  });

  it("doubles a trailing backslash before the closing quote (paths often end in one)", () => {
    const script = buildWindowsWrapperScript(req({ args: ["C:\\repo\\"] }));
    assert.ok(script.includes(String.raw`'"C:\repo\\"'`));
  });

  it("escapes an embedded quote without corrupting the backslash run before it", () => {
    const script = buildWindowsWrapperScript(req({ args: ['foo"bar'] }));
    assert.ok(script.includes(String.raw`'"foo\"bar"'`));
  });

  it("sets environment variables via $env: before Start-Process", () => {
    const script = buildWindowsWrapperScript(req({ env: { ASPNETCORE_ENVIRONMENT: "Development" } }));
    assert.ok(script.includes("$env:ASPNETCORE_ENVIRONMENT = 'Development'\r\n"));
  });

  it("pauses for a keypress by default, but not when pauseOnExit is false", () => {
    assert.ok(buildWindowsWrapperScript(req()).includes("Read-Host | Out-Null"));
    const script = buildWindowsWrapperScript(req({ pauseOnExit: false }));
    assert.ok(!script.includes("Read-Host"));
    assert.ok(script.includes('Write-Host "Process exited."\r\n'));
  });
});
