// The stacks and stops are those netcoredbg reports for a program of this shape:
//   Main: 5 Outer(i); 6 int after = i;   Outer: 25 int y = Inner(x); 26 return;   Inner: 30, 31
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DapAnswer } from "../../../src/debug/dapRequests.js";
import { HandledBreakpoints } from "../../../src/debug/breakpoints/handledBreakpoints.js";

const FILE = "/app/Program.cs";
const MAIN = ["Program.<Main>$()", 5] as const;
const OUTER = ["Calc.Outer()", 25] as const;
const INNER = ["Calc.Inner()", 30] as const;
type Stack = (readonly [string, number])[];

class Session {
  /** What VS Code sees. */
  readonly seen: string[] = [];
  readonly logs: string[] = [];
  /** What netcoredbg is asked, without the stacks. */
  readonly asked: string[] = [];
  stacks: Record<number, Stack> = { 1: [MAIN] };
  values: Record<string, DapAnswer | (() => DapAnswer)> = {};
  refused: string[] = [];
  private seq = 0;

  readonly breakpoints = new HandledBreakpoints({
    request: async (command, args) => {
      const { threadId } = args as { threadId: number };
      if (command === "stackTrace") {
        const stackFrames = this.stacks[threadId].map(([name, line], id) => ({ id, name, line, source: { path: FILE } }));
        return { success: true, body: { stackFrames } };
      }
      this.asked.push(`${command} ${threadId}`);
      return { success: !this.refused.includes(command) };
    },
    evaluate: async ({ expression }) => {
      const value = this.values[expression];
      return (typeof value === "function" ? value() : value) ?? { success: false, message: `error: The name '${expression}' does not exist` };
    },
    send: (message) => this.see(message),
    log: (text) => this.logs.push(text),
  });

  private see(message: unknown): void {
    const { event, body } = message as { event?: string; body?: { reason?: string } };
    if (event === "stopped") {
      this.seen.push(body?.reason ?? "");
    }
  }

  /** Sends a list of breakpoints; returns what netcoredbg got and what VS Code is answered. */
  set(breakpoints: object[], command = "setBreakpoints"): { given: object[]; answered: { line?: number; message?: string; verified?: boolean }[] } {
    const { given, confirm } = this.setLater(breakpoints, command);
    return { given, answered: confirm() };
  }

  setLater(breakpoints: object[], command = "setBreakpoints"): { given: { line?: number }[]; confirm: () => { line?: number; message?: string }[] } {
    const seq = ++this.seq;
    const args = { ...(command === "setBreakpoints" && { source: { path: FILE } }), breakpoints };
    const sent = this.breakpoints.outgoing({ seq, type: "request", command, arguments: args });
    const given = sent.arguments.breakpoints as { line?: number }[];
    const body = { breakpoints: given.map(({ line }, i) => ({ id: seq * 100 + i, line, verified: true })) };
    const confirm = () =>
      (this.breakpoints.incoming({ type: "response", request_seq: seq, success: true, command, body }) as { body: typeof body }).body.breakpoints;
    return { given, confirm };
  }

  user(command: string, threadId = 1): void {
    this.breakpoints.outgoing({ seq: ++this.seq, type: "request", command, arguments: { threadId } });
  }

  async stop(reason: string, stack: Stack, threadId = 1): Promise<void> {
    this.stacks[threadId] = stack;
    const message = this.breakpoints.incoming({ type: "event", event: "stopped", body: { reason, threadId, allThreadsStopped: true } });
    if (message) {
      this.see(message);
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const int = (value: number): DapAnswer => ({ success: true, body: { result: String(value), type: "int" } });
const bool = (value: boolean): DapAnswer => ({ success: true, body: { result: String(value), type: "bool" } });
const text = (value: string): DapAnswer => ({ success: true, body: { result: JSON.stringify(value), type: "string" } });

test("netcoredbg gets plain breakpoints, and VS Code an answer for each of its own", () => {
  const session = new Session();
  const { given, answered } = session.set([
    { line: 5, condition: "i > 1" },
    { line: 25, hitCondition: "often" },
    { line: 30, condition: "x > 1", hitCondition: "5" },
    { line: 31, logMessage: "x" },
  ]);
  assert.deepEqual(given, [{ line: 5, condition: "i > 1" }, { line: 30 }, { line: 31 }]);
  assert.deepEqual(answered.map(({ line }) => line), [5, 25, 30, 31]);
  assert.equal(answered[1].verified, false);
  assert.match(answered[1].message ?? "", /'often' is not a hit count/);
});

test("without such a breakpoint nothing is asked, and stops go straight through", async () => {
  const session = new Session();
  session.set([{ line: 5, condition: "i > 1" }]);
  session.user("next");
  await session.stop("breakpoint", [MAIN]);
  assert.deepEqual(session.seen, ["breakpoint"]);
  assert.deepEqual(session.asked, []);
});

test("a logpoint writes its message and the program goes on", async () => {
  const session = new Session();
  session.values = { x: int(3), name: text('a "b"') };
  session.set([{ line: 30, logMessage: "x={x} \\{{name}\\} {nope}" }]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual(session.logs, [`x=3 {a "b"} {nope: The name 'nope' does not exist}`]);
  assert.deepEqual(session.asked, ["continue 1"]);
  assert.deepEqual(session.seen, []);
});

test("other stops at the same time are not touched", async () => {
  const session = new Session();
  session.set([{ line: 30, logMessage: "x" }]);
  for (const reason of ["exception", "pause", "entry"]) {
    await session.stop(reason, [INNER, OUTER, MAIN]);
  }
  await session.stop("breakpoint", [OUTER, MAIN]);
  assert.deepEqual(session.seen, ["exception", "pause", "entry", "breakpoint"]);
  assert.deepEqual(session.logs, []);
});

test("a hit count is kept while its breakpoint stays the same, and forgotten with it", async () => {
  const session = new Session();
  const third = { line: 30, hitCondition: "3" };
  const hit = (): Promise<void> => session.stop("breakpoint", [INNER, OUTER, MAIN]);
  session.set([third]);
  await hit();
  await hit();
  session.set([{ line: 5 }, third]);
  await hit();
  assert.deepEqual(session.seen, ["breakpoint"]);
  session.set([{ line: 5 }]);
  session.set([third]);
  await hit();
  await hit();
  assert.equal(session.seen.length, 1);
  await hit();
  assert.equal(session.seen.length, 2);
});

test("a stop before netcoredbg has the new list belongs to the old one", async () => {
  const session = new Session();
  session.set([{ line: 30, logMessage: "old" }]);
  const { confirm } = session.setLater([{ line: 30, logMessage: "new" }]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  confirm();
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual(session.logs, ["old", "new"]);
});

test("only hits that meet the condition count", async () => {
  const session = new Session();
  let x = 0;
  session.values = { "x > 2": () => bool(x > 2) };
  session.set([{ line: 30, condition: "x > 2", hitCondition: ">=2", logMessage: "hit" }]);
  for (x = 1; x <= 5; x++) {
    await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  }
  assert.equal(session.logs.length, 2);
  assert.deepEqual(session.seen, []);
});

test("a broken condition is explained: a logpoint goes on, another breakpoint stops", async () => {
  const session = new Session();
  session.values = { x: int(1) };
  session.set([{ line: 30, condition: "nope", logMessage: "never" }]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual(session.logs.splice(0), ["The condition 'nope' of a breakpoint failed: The name 'nope' does not exist"]);
  assert.deepEqual(session.seen, []);
  session.set([{ line: 30, condition: "x", hitCondition: ">5" }]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual(session.logs, ["The condition 'x' of a breakpoint failed: it is neither true nor false"]);
  assert.deepEqual(session.seen, ["breakpoint"]);
});

test("several breakpoints on a line are each looked at", async () => {
  const session = new Session();
  session.values = { "x > 2": bool(false) };
  session.set([{ line: 30, logMessage: "logged" }, { line: 30, condition: "x > 2" }, { line: 30, hitCondition: "2" }]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual([session.logs.length, session.seen.length], [1, 0]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual([session.logs.length, session.seen.length], [2, 1]);
});

test("a breakpoint netcoredbg moves to another line is still found", async () => {
  const session = new Session();
  session.set([{ line: 28, logMessage: "moved" }]);
  session.breakpoints.incoming({ type: "event", event: "breakpoint", body: { reason: "changed", breakpoint: { id: 100, line: 30 } } });
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual(session.logs, ["moved"]);
});

test("function breakpoints have hit counts, too", async () => {
  const session = new Session();
  const { given } = session.set([{ name: "Calc.Inner", hitCondition: "2" }], "setFunctionBreakpoints");
  assert.deepEqual(given, [{ name: "Calc.Inner" }]);
  await session.stop("breakpoint", [["Calc.Inner()", 29], OUTER, MAIN]);
  assert.deepEqual(session.seen, []);
  await session.stop("breakpoint", [["Calc.Inner()", 29], OUTER, MAIN]);
  assert.deepEqual(session.seen, ["breakpoint"]);
});

test("Pause while a message is written stops there", async () => {
  const session = new Session();
  session.values = { x: () => (session.user("pause"), int(1)) };
  session.set([{ line: 30, logMessage: "{x}" }]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual([session.seen, session.asked, session.logs], [["pause"], [], ["1"]]);
});

test("Stop while a message is written ends it all", async () => {
  const session = new Session();
  session.values = { x: () => (session.user("disconnect"), int(1)) };
  session.set([{ line: 30, logMessage: "{x}" }]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual([session.seen, session.asked], [[], []]);
});

test("VS Code hears of the stop when the program cannot go on", async () => {
  const session = new Session();
  session.refused = ["continue"];
  session.set([{ line: 30, logMessage: "x" }]);
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  assert.deepEqual(session.seen, ["breakpoint"]);
});

test("a step over a call with a logpoint in it still ends after the call", async () => {
  const session = new Session();
  session.set([{ line: 30, logMessage: "inside" }]);
  session.user("next");
  await session.stop("breakpoint", [INNER, OUTER, MAIN]);
  await session.stop("step", [OUTER, MAIN]);
  await session.stop("step", [MAIN]);
  assert.deepEqual([session.seen, session.logs], [[], ["inside"]]);
  assert.deepEqual(session.asked, ["stepOut 1", "stepOut 1", "next 1"]);
  await session.stop("step", [["Program.<Main>$()", 6]]);
  assert.deepEqual(session.seen, ["step"]);
});

test("a step waits until its start is known: netcoredbg cancels what it was asked before one", async () => {
  const session = new Session();
  assert.equal(session.breakpoints.stepReady, undefined);
  session.set([{ line: 30, logMessage: "inside" }]);
  session.user("next");
  const ready = session.breakpoints.stepReady;
  assert.ok(ready);
  await ready;
  session.user("continue");
  assert.equal(session.breakpoints.stepReady, undefined);
});

test("a step that ends at a logpoint writes the message once and stops", async () => {
  const session = new Session();
  session.set([{ line: 25, logMessage: "outer" }]);
  session.stacks[1] = [["Calc.Outer()", 24], MAIN];
  session.user("next");
  await session.stop("step", [OUTER, MAIN]);
  assert.deepEqual([session.seen, session.logs], [["step"], ["outer"]]);
  // Back from Inner the program stands in the middle of line 25, which is no new hit.
  session.stacks[1] = [["Calc.Inner()", 32], OUTER, MAIN];
  session.user("next");
  await session.stop("step", [OUTER, MAIN]);
  assert.deepEqual([session.seen, session.logs], [["step", "step"], ["outer"]]);
});

test("Step Out passes a logpoint on its way", async () => {
  const session = new Session();
  session.set([{ line: 26, logMessage: "return" }]);
  session.stacks[1] = [OUTER, MAIN];
  session.user("stepOut");
  await session.stop("breakpoint", [["Calc.Outer()", 26], MAIN]);
  assert.deepEqual([session.asked, session.seen], [["stepOut 1"], []]);
  await session.stop("step", [MAIN]);
  assert.deepEqual([session.seen, session.logs], [["step"], ["return"]]);
});

test("a step goes on when another thread meets the logpoint, or says that it cannot", async () => {
  const session = new Session();
  session.set([{ line: 30, logMessage: "other" }]);
  session.user("next");
  await session.stop("breakpoint", [INNER], 2);
  assert.deepEqual([session.asked, session.seen], [["next 1"], []]);
  session.stacks[1] = [["System.Threading.Thread.Join()", 0], MAIN];
  session.refused = ["stepOut"];
  await session.stop("breakpoint", [INNER], 2);
  assert.deepEqual(session.seen, ["step"]);
  assert.match(session.logs.at(-1) ?? "", /The step ends here/);
});

test("a step over an await is found again in the thread it goes on in", async () => {
  const session = new Session();
  const run = ["Program.<<Main>$>d__0.MoveNext()", 5] as const;
  const pool: Stack = [["ExecutionContext.RunInternal()", 0], ["Task.RunContinuations()", 0]];
  session.set([{ line: 30, logMessage: "async" }]);
  session.stacks[1] = [run, ["Program.<Main>()", 0]];
  session.user("next");
  session.stacks[1] = [["WaitHandle.WaitOne()", 0], ["Program.<Main>()", 0], ["x", 0]];
  await session.stop("breakpoint", [["Calc.<WaitAsync>d__4.MoveNext()", 30], ...pool], 2);
  await session.stop("step", [run, ...pool, ...pool], 2);
  assert.deepEqual([session.asked, session.seen], [["stepOut 2", "next 2"], []]);
  await session.stop("step", [["Program.<<Main>$>d__0.MoveNext()", 6], ...pool, ...pool], 2);
  assert.deepEqual(session.seen, ["step"]);
});
