// Answers VS Code's requests for values: what netcoredbg says, with collections, dates and `.Length`
// made readable. Nothing here runs code of the program except an expression the user asked for.

import type { DapAnswer, DapBody, DapRequest } from "../dapRequests.js";
import { openCollection, type CollectionItem, type CollectionView, type Variable } from "./collectionView.js";
import { arrayLength, evaluateWithLength } from "./lengthExpression.js";
import { wellKnownText } from "./wellKnownValues.js";

/** VS Code asks for the items of anything larger page by page, in hundreds. */
const PAGE_SIZE = 100;
/** Far above netcoredbg's own references, which count up from 1 after every stop. */
const FIRST_VIEW = 1_000_000_000;
export const RAW_VIEW = "Raw View";
const READ_ONLY = { attributes: ["readOnly"] };

/** What hovering may evaluate: names and simple indexes, so that it can never call a method. */
const HOVER_PATH = /^(?!(?:true|false|null)$)@?[\p{L}_][\p{L}\p{N}_]*(?:\.@?[\p{L}_][\p{L}\p{N}_]*|\[(?:\d+|"[^"\\]*")\])*$/u;

interface OpenView {
  view: CollectionView;
  raw: Variable;
  /** What a change of an item has to be applied to, by the name VS Code knows it by. */
  targets: Map<string, CollectionItem["target"]>;
}

type Shown = Pick<Variable, "value" | "variablesReference"> & Partial<Variable>;

export interface VariablesArguments {
  variablesReference: number;
  filter?: string;
  start?: number;
  count?: number;
}

export class ReadableValues {
  private readonly views = new Map<number, OpenView>();
  private nextView = FIRST_VIEW;

  constructor(private readonly request: DapRequest) {}

  /** The answer to one of VS Code's requests, or undefined when the request is none about values. */
  answer(command: string | undefined, args: unknown): Promise<DapAnswer> | undefined {
    switch (command) {
      case "variables":
        return this.variables(args as VariablesArguments);
      case "evaluate":
        return this.evaluate(args as { expression: string; frameId?: number; context?: string });
      case "setVariable":
        return this.setVariable(args as { variablesReference: number; name: string; value: string });
      case "setExpression":
        return this.request(command, args as object).then((answer) => this.readable(answer, "value"));
      default:
        return undefined;
    }
  }

  async evaluate(args: { expression: string; frameId?: number; context?: string }): Promise<DapAnswer> {
    if (args.context === "hover" && !HOVER_PATH.test(args.expression)) {
      return { success: false, message: "Not evaluated on hover." };
    }
    return this.readable(await evaluateWithLength(this.request, args), "result");
  }

  /** The program has stopped anew, and netcoredbg has forgotten its references. */
  reset(): void {
    this.views.clear();
  }

  private async variables({ filter, ...args }: VariablesArguments): Promise<DapAnswer> {
    const open = this.views.get(args.variablesReference);
    if (open) {
      return this.items(open, { filter, ...args });
    }
    // netcoredbg pages arrays, but has no elements to give when asked for "indexed" ones only.
    const answer = await this.request("variables", args);
    const variables = answer.body?.variables as Variable[] | undefined;
    return variables ? { ...answer, body: { ...answer.body, variables: await this.allShown(variables) } } : answer;
  }

  private async items(open: OpenView, { filter, start = 0, count = Infinity }: VariablesArguments): Promise<DapAnswer> {
    const { view, raw, targets } = open;
    if (filter === "named") {
      return { success: true, body: { variables: [raw] } };
    }
    try {
      const items = await view.items(start, count || Infinity);
      items.forEach(({ variable, target }) => targets.set(variable.name, target));
      const variables = await this.allShown(
        items.map(({ variable, target }) => (target ? variable : { ...variable, presentationHint: READ_ONLY })),
      );
      const withRaw = filter === undefined && start + items.length >= view.count;
      return { success: true, body: { variables: withRaw ? [...variables, raw] : variables } };
    } catch (err) {
      return { success: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  private async setVariable(args: { variablesReference: number; name: string; value: string }): Promise<DapAnswer> {
    const open = this.views.get(args.variablesReference);
    const target = open?.targets.get(args.name);
    if (open && !target) {
      return { success: false, message: `${args.name} cannot be changed.` };
    }
    return this.readable(await this.request("setVariable", { ...args, ...target }), "value");
  }

  /** For answers that are themselves a value, which they carry in `key`. */
  private async readable(answer: DapAnswer, key: "result" | "value"): Promise<DapAnswer> {
    if (!answer.success || !answer.body) {
      return answer;
    }
    const { value, ...rest } = await this.shown({ ...answer.body, value: answer.body[key] } as Shown);
    return { ...answer, body: { ...rest, [key]: value } as DapBody };
  }

  private allShown(variables: Variable[]): Promise<Variable[]> {
    return Promise.all(variables.map((variable) => this.shown(variable)));
  }

  private async shown<T extends Shown>(variable: T): Promise<T> {
    const { value, variablesReference } = variable;
    if (!variablesReference || !value?.startsWith("{")) {
      return variable;
    }
    const size = arrayLength(value);
    if (size !== undefined) {
      return size > PAGE_SIZE ? { ...variable, indexedVariables: size, namedVariables: undefined } : variable;
    }
    const view = await openCollection(this.request, value, variablesReference);
    if (!view) {
      const text = await wellKnownText(this.request, value, variablesReference);
      return text === undefined ? variable : { ...variable, value: text };
    }
    const raw = { name: RAW_VIEW, value: "", variablesReference, namedVariables: variable.namedVariables, presentationHint: READ_ONLY };
    this.views.set(this.nextView, { view, raw, targets: new Map() });
    const paged = view.count > PAGE_SIZE;
    return {
      ...variable,
      value: `Count = ${view.count}`,
      variablesReference: this.nextView++,
      indexedVariables: paged ? view.count : undefined,
      namedVariables: paged ? 1 : undefined,
    };
  }
}

/** A value as part of a log message: a string without its quotes. */
export function logText(body: DapBody | undefined): string {
  const text = String(body?.result ?? "");
  if (body?.type !== "string" || !text.startsWith('"')) {
    return text;
  }
  try {
    return JSON.parse(text) as string;
  } catch {
    return text.slice(1, -1);
  }
}
