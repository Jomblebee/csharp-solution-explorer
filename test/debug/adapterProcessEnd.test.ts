import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { AdapterProcess, onAdapterProcessEnd } from "../../src/debug/adapterProcessEnd.js";

const fakeProcess = (): EventEmitter & AdapterProcess => new EventEmitter() as EventEmitter & AdapterProcess;

describe("onAdapterProcessEnd", () => {
  it("waits for the pipes when the exit is reported before the last output was read", () => {
    // The order seen on Windows CI: exit first, then the rest of stdout, then close.
    const child = fakeProcess();
    const seen: string[] = [];
    onAdapterProcessEnd(child, (code, signal) => seen.push(`end ${String(code)} ${String(signal)}`));
    child.emit("exit", 0, null);
    seen.push("last output");
    child.emit("close", 0, null);
    assert.deepEqual(seen, ["last output", "end 0 null"]);
  });

  it("ends once, with the exit's code and signal", () => {
    const child = fakeProcess();
    const ends: unknown[] = [];
    onAdapterProcessEnd(child, (code, signal) => ends.push([code, signal]));
    child.emit("exit", null, "SIGTERM");
    child.emit("close", null, "SIGTERM");
    child.emit("close", null, "SIGTERM");
    assert.deepEqual(ends, [[null, "SIGTERM"]]);
  });

  it("still ends when a pipe stays open after the exit", async () => {
    const child = fakeProcess();
    let ended = false;
    onAdapterProcessEnd(child, () => (ended = true), 20);
    child.emit("exit", 3, null);
    assert.equal(ended, false);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(ended, true);
  });

  it("ends a real process only after its whole output was read", async () => {
    const size = 1_000_000;
    const child = spawn(process.execPath, ["-e", `process.stdout.write("x".repeat(${size}), () => process.exit(4))`]);
    let read = 0;
    child.stdout.on("data", (chunk: Buffer) => (read += chunk.length));
    const result = await new Promise<{ code: number | null; readAtEnd: number }>((resolve) =>
      onAdapterProcessEnd(child, (code) => resolve({ code, readAtEnd: read })),
    );
    assert.deepEqual(result, { code: 4, readAtEnd: size });
  });
});
