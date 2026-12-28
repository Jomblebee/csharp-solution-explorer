// Carries on with a step that a logpoint or a hit that does not count has interrupted. netcoredbg gives
// a step up at every breakpoint it stops at, and continuing the program then would let it run away
// from the user who pressed Step Over. So the step is put together again: out of the methods called
// since, and then on from the statement it started at.

import type { DapRequest } from "../dapRequests.js";

export type StepKind = "next" | "stepIn" | "stepOut";

export interface Frame {
  id: number;
  name: string;
  line: number;
  source?: { path?: string };
}

/**
 * `finished`: the program stands where the step ends. `running`: another step is under way.
 * `lost`: netcoredbg cannot step from here, e.g. while the thread waits for a lock.
 */
export type StepState = "finished" | "running" | "lost";

/** Where a stack is, seen from the method the step started in; `above` is one of its callers. */
type Position = "at" | "inside" | "above" | "elsewhere";

export async function readStack(request: DapRequest, threadId: number): Promise<Frame[]> {
  return ((await request("stackTrace", { threadId })).body?.stackFrames ?? []) as Frame[];
}

export class InterruptedStep {
  /** The methods on the stack when the step began, the innermost first. */
  private start: string[] = [];
  /** The step may be sent once this is resolved; earlier, netcoredbg would cancel the question for the stack. */
  readonly ready: Promise<void>;
  /** Whether the step under way ends the user's step, or only leaves a method on the way there. */
  private last = true;

  constructor(
    private readonly request: DapRequest,
    private readonly kind: StepKind,
    private threadId: number,
  ) {
    this.ready = readStack(request, threadId).then((stack) => this.startAt(stack));
  }

  get underWay(): boolean {
    return !this.last;
  }

  /** Whether a finished step stands at the start of a statement, and not in the middle of the one it returned to. */
  atNewStatement(threadId: number, stack: Frame[]): boolean {
    return this.kind !== "stepOut" && !(threadId === this.threadId && stack.length < this.start.length);
  }

  /** A breakpoint has stopped the program, but the user is not to see it. */
  async afterBreakpoint(hitThreadId: number, hitStack: Frame[]): Promise<StepState> {
    let threadId = this.threadId;
    let position = this.position(threadId === hitThreadId ? hitStack : await readStack(this.request, threadId));
    if (position === "elsewhere") {
      // After an `await` the method goes on in any thread, here most likely.
      threadId = hitThreadId;
      position = this.position(hitStack);
    }
    if (threadId === hitThreadId) {
      const leftOrPassed = position === "above" || (position === "at" && this.kind !== "stepOut");
      if (leftOrPassed || this.kind === "stepIn") {
        return "finished";
      }
    }
    if (position === "inside" || position === "elsewhere") {
      return this.send("stepOut", threadId, false);
    }
    return this.send(position === "above" ? "next" : this.kind, threadId, true);
  }

  /** The step sent by `afterBreakpoint` has ended. */
  async afterStep(threadId: number, stack: Frame[]): Promise<StepState> {
    const position = this.position(stack);
    if (this.last || position === "above" || (position === "elsewhere" && this.kind === "stepOut")) {
      return "finished";
    }
    if (position !== "at") {
      return this.send("stepOut", threadId, false);
    }
    this.startAt(stack);
    // The program stands in the statement again whose call was stepped over.
    return this.send(this.kind === "stepOut" ? "stepOut" : "next", threadId, true);
  }

  private startAt(stack: Frame[]): void {
    this.start = stack.map((frame) => frame.name);
  }

  private position(stack: Frame[]): Position {
    const deeper = stack.length - this.start.length;
    if (deeper > 0 && stack[deeper].name === this.start[0]) {
      return "inside";
    }
    if (deeper < 0 && stack[0]?.name === this.start[-deeper]) {
      return "above";
    }
    return stack[0]?.name === this.start[0] ? "at" : "elsewhere";
  }

  private async send(command: StepKind, threadId: number, last: boolean): Promise<StepState> {
    this.threadId = threadId;
    this.last = last;
    return (await this.request(command, { threadId })).success ? "running" : "lost";
  }
}
