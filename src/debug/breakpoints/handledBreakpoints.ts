// Logpoints and hit counts, which netcoredbg does not have: it would stop at every hit. Such a breakpoint
// is given to netcoredbg as a plain one, and at every stop it is decided here whether VS Code hears of
// it. All other breakpoints and stops go through untouched.

import type { DapAnswer, DapRequest } from "../dapRequests.js";
import { usesLength } from "../values/lengthExpression.js";
import { logText } from "../values/readableValues.js";
import { hitConditionError, parseHitCondition, parseLogMessage, type HitCondition, type LogPart } from "./breakpointRules.js";
import { InterruptedStep, readStack, type Frame, type StepKind } from "./interruptedStep.js";

interface SentBreakpoint {
  line?: number;
  column?: number;
  /** Only of a function breakpoint. */
  name?: string;
  condition?: string;
  hitCondition?: string;
  logMessage?: string;
}

interface Breakpoint extends SentBreakpoint {
  /** Tells whether it is still the same one when VS Code sends its list again. */
  key: string;
  id?: number;
  stopsAt?: HitCondition;
  log?: LogPart[];
  /** Whether netcoredbg cannot do it alone. */
  ours: boolean;
  hits: number;
}

interface Request {
  seq: number;
  type: string;
  command?: string;
  arguments?: { source?: { path?: string }; breakpoints?: SentBreakpoint[]; threadId?: number };
}

interface Message {
  type?: string;
  event?: string;
  request_seq?: number;
  success?: boolean;
  body?: { breakpoints?: Answered[]; breakpoint?: Answered; reason?: string; threadId?: number };
}

interface Answered {
  id?: number;
  line?: number;
  verified?: boolean;
  message?: string;
}

/** A list of breakpoints netcoredbg has not confirmed yet; one it was not given has its error instead. */
interface Pending {
  list: string;
  breakpoints: (Breakpoint | Answered)[];
}

export interface BreakpointHost {
  request: DapRequest;
  evaluate: (args: { expression: string; frameId: number }) => Promise<DapAnswer>;
  /** Shows VS Code a message that was held back. */
  send: (message: object) => void;
  log: (text: string, category: "console" | "stderr", frame: Frame) => void;
}

const FUNCTIONS = "functions";
const isValid = (breakpoint: Breakpoint | Answered): breakpoint is Breakpoint => "key" in breakpoint;
/** Windows does not tell upper and lower case apart, and VS Code and netcoredbg may write a path differently. */
const listOf = (path: string): string => path.replaceAll("\\", "/").toLowerCase();

export class HandledBreakpoints {
  /** By source file, and `functions` for function breakpoints. */
  private readonly lists = new Map<string, Breakpoint[]>();
  private readonly pending = new Map<number, Pending>();
  /** The step the user is waiting for. */
  private step: InterruptedStep | undefined;
  /** netcoredbg ignores Pause while the program stands, which VS Code does not know at a hidden stop. */
  private pauseWanted = false;
  private ended = false;

  constructor(private readonly host: BreakpointHost) {}

  /** Takes note of a request of VS Code, and returns it as netcoredbg is to get it. */
  outgoing<T extends object>(message: T): T {
    const { type, command, arguments: args } = message as Request;
    if (type !== "request") {
      return message;
    }
    switch (command) {
      case "setBreakpoints":
      case "setFunctionBreakpoints":
        return this.setBreakpoints(message as Request) as T;
      case "next":
      case "stepIn":
      case "stepOut":
        this.step = this.hasOurs() ? new InterruptedStep(this.host.request, command as StepKind, args?.threadId as number) : undefined;
        break;
      case "continue":
        this.step = undefined;
        break;
      case "pause":
        this.pauseWanted = true;
        break;
      case "terminate":
      case "disconnect":
        this.end();
        break;
    }
    return message;
  }

  /** What the step just taken note of has to wait for before netcoredbg gets it. */
  get stepReady(): Promise<void> | undefined {
    return this.step?.ready;
  }

  /** Returns the message for VS Code; undefined when it must not see it, or not yet. */
  incoming(message: unknown): unknown {
    const { type, event, request_seq, success, body } = message as Message;
    if (type === "response") {
      const pending = this.pending.get(request_seq as number);
      this.pending.delete(request_seq as number);
      return pending && success !== false ? this.confirmed(message as Message, pending) : message;
    }
    if (event === "breakpoint" && body?.breakpoint) {
      const { id, line } = body.breakpoint;
      for (const breakpoint of [...this.lists.values()].flat()) {
        if (breakpoint.id === id && line) {
          breakpoint.line = line;
        }
      }
    } else if (event === "stopped") {
      const mayBeOurs = body?.reason === "breakpoint" || body?.reason === "step";
      if (mayBeOurs && (this.hasOurs() || this.step?.underWay)) {
        // Whatever goes wrong, the program must not stand still without VS Code knowing.
        this.stopped(message as Message).catch(() => this.show(message as Message));
        return undefined;
      }
      this.step = undefined;
      this.pauseWanted = false;
    }
    return message;
  }

  /** The session is ending; a stop from now on is of no interest. */
  end(): void {
    this.ended = true;
  }

  private hasOurs(): boolean {
    return [...this.lists.values()].some((list) => list.some((breakpoint) => breakpoint.ours));
  }

  private setBreakpoints(request: Request): Request {
    const path = request.arguments?.source?.path;
    const sent = request.arguments?.breakpoints;
    if (!sent || (request.command === "setBreakpoints" && !path)) {
      return request;
    }
    const breakpoints = sent.map(readBreakpoint);
    this.pending.set(request.seq, { list: path === undefined ? FUNCTIONS : listOf(path), breakpoints });
    const given = sent.flatMap((original, i) => {
      const breakpoint = breakpoints[i];
      if (!isValid(breakpoint)) {
        return [];
      }
      const { condition: _condition, hitCondition: _hitCondition, logMessage: _logMessage, ...plain } = original;
      return [breakpoint.ours ? plain : original];
    });
    return { ...request, arguments: { ...request.arguments, breakpoints: given } };
  }

  /** netcoredbg has the new list. Only now, since a stop before its answer still belongs to the old one. */
  private confirmed(message: Message, { list, breakpoints }: Pending): Message {
    const old = [...(this.lists.get(list) ?? [])];
    const answers = [...(message.body?.breakpoints ?? [])];
    const current: Breakpoint[] = [];
    const all = breakpoints.map((breakpoint) => {
      if (!isValid(breakpoint)) {
        return breakpoint;
      }
      const answer = answers.shift() ?? {};
      const same = old.findIndex(({ key }) => key === breakpoint.key);
      const hits = same === -1 ? 0 : old.splice(same, 1)[0].hits;
      current.push({ ...breakpoint, hits, id: answer.id, line: answer.line || breakpoint.line });
      return answer;
    });
    this.lists.set(list, current);
    return { ...message, body: { ...message.body, breakpoints: all } };
  }

  private async stopped(message: Message): Promise<void> {
    const threadId = message.body?.threadId as number;
    const stack = await readStack(this.host.request, threadId);
    const step = this.step;
    if (this.ended) {
      return;
    }
    if (message.body?.reason === "step") {
      if (step?.underWay && (await step.afterStep(threadId, stack)) === "running") {
        return;
      }
      // netcoredbg does not report the breakpoint a step ends at, so its message would be missing.
      if (stack.length > 0 && step?.atNewStatement(threadId, stack)) {
        await this.stopsAt(this.at(stack[0]), stack[0]);
      }
      this.show(message);
      return;
    }
    const breakpoints = stack.length > 0 ? this.at(stack[0]) : [];
    if (!breakpoints.some(({ ours }) => ours) || (await this.stopsAt(breakpoints, stack[0]))) {
      this.show(message);
    } else if (this.ended) {
      return;
    } else if (this.pauseWanted) {
      this.show(message, "pause");
    } else if (!step) {
      if (!(await this.host.request("continue", { threadId })).success) {
        this.show(message);
      }
    } else {
      const state = await step.afterBreakpoint(threadId, stack);
      if (state === "lost") {
        this.host.log("The step ends here: the debugger cannot continue it past this breakpoint.", "stderr", stack[0]);
      }
      if (state !== "running") {
        this.show(message, "step");
      }
    }
  }

  private show(message: Message, reason = message.body?.reason): void {
    if (this.ended) {
      return;
    }
    this.step = undefined;
    this.pauseWanted = false;
    this.host.send({ ...message, body: { ...message.body, reason } });
  }

  private at(frame: Frame): Breakpoint[] {
    const path = frame.source?.path;
    const inLine = path === undefined ? [] : (this.lists.get(listOf(path)) ?? []).filter(({ line }) => line === frame.line);
    if (inLine.length > 0) {
      return inLine;
    }
    // `Calc.Add()` or `Calc.Add<int>()`, where the user may have written just `Add`.
    const method = `.${frame.name.replace(/(<[^()]*>)?\(.*$/, "")}`;
    return (this.lists.get(FUNCTIONS) ?? []).filter(({ name }) => method.endsWith(`.${name?.replace(/\(.*$/, "")}`));
  }

  /** Counts the hit for all breakpoints of a line, writes their messages, and tells whether one stops the program. */
  private async stopsAt(breakpoints: Breakpoint[], frame: Frame): Promise<boolean> {
    let stops = false;
    for (const breakpoint of breakpoints) {
      stops = (await this.isHit(breakpoint, frame)) || stops;
    }
    return stops;
  }

  private async isHit(breakpoint: Breakpoint, frame: Frame): Promise<boolean> {
    if (breakpoint.condition) {
      const { success, message, body } = await this.host.evaluate({ expression: breakpoint.condition, frameId: frame.id });
      if (!success || body?.type !== "bool") {
        const reason = success ? "it is neither true nor false" : errorText(message);
        this.host.log(`The condition '${breakpoint.condition}' of a breakpoint failed: ${reason}`, "stderr", frame);
        return !breakpoint.log; // Stops then, as netcoredbg does.
      }
      if (body.result !== "true") {
        return false;
      }
    }
    breakpoint.hits++;
    if (breakpoint.stopsAt && !breakpoint.stopsAt(breakpoint.hits)) {
      return false;
    }
    if (!breakpoint.log) {
      return true;
    }
    let text = "";
    for (const part of breakpoint.log) {
      text += part.expression ? await this.valueText(part.text, frame) : part.text;
    }
    this.host.log(text, "console", frame);
    return false;
  }

  private async valueText(expression: string, frame: Frame): Promise<string> {
    // Cannot hang: netcoredbg ends an evaluation after a few seconds.
    const { success, message, body } = await this.host.evaluate({ expression, frameId: frame.id });
    return success ? logText(body) : `{${expression}: ${errorText(message)}}`;
  }
}

const errorText = (message: string | undefined): string => (message ?? "it cannot be evaluated").replace(/^error: /, "").trim();

/** The breakpoint, or the answer for VS Code when it can never be hit as the user wants. */
function readBreakpoint(sent: SentBreakpoint): Breakpoint | Answered {
  const { line, column, name, condition, hitCondition, logMessage } = sent;
  const stopsAt = hitCondition ? parseHitCondition(hitCondition) : undefined;
  if (hitCondition && !stopsAt) {
    return { verified: false, line, message: hitConditionError(hitCondition) };
  }
  return {
    ...sent,
    key: JSON.stringify([line, column, name, condition, hitCondition, logMessage]),
    stopsAt,
    log: logMessage ? parseLogMessage(logMessage) : undefined,
    ours: Boolean(hitCondition || logMessage || (condition && usesLength(condition))),
    hits: 0,
  };
}
