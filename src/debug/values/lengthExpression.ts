// netcoredbg knows no `.Length` of strings and arrays: the runtime gives them no such property for a
// debugger to find. So the length is asked for in another way and put into the expression as a number.

import type { DapAnswer, DapRequest } from "../dapRequests.js";

const UNKNOWN_NAME = /does not exist in the current context/;
const STRING = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'`;
const NAME = String.raw`@?[\p{L}_][\p{L}\p{N}_]*`;
const PATH = String.raw`(?<![\p{L}\p{N}_.])${NAME}(?:\s*\.\s*${NAME}|\[(?:${STRING}|[^\[\]"'])*\])*`;
/** Literals come first, so that a `.Length` inside one is passed over. */
const LENGTHS = new RegExp(String.raw`${STRING}|(${PATH})\s*\.\s*Length(?![\p{L}\p{N}_]|\s*[.(\[])`, "gu");
const LITERALS = new RegExp(STRING, "g");

/** The size at the end of `{int[3]}`, `{int[2, 3]}` or `{int[2][]}`; of an array of arrays the outer one. */
export function arrayLength(value: string): number | undefined {
  const match = /^\{[^[\]]*\[(\d+(?:, \d+)*)\](?:\[,*\])*\}$/.exec(value);
  return match?.[1].split(", ").reduce((product, size) => product * Number(size), 1);
}

export const usesLength = (expression: string): boolean => /\.\s*Length\b/.test(expression);

/** Evaluates like netcoredbg, and also with `.Length` of strings and arrays. */
export async function evaluateWithLength(request: DapRequest, args: { expression: string; frameId?: number }): Promise<DapAnswer> {
  const answer = await request("evaluate", args);
  const { expression } = args;
  if (answer.success || !UNKNOWN_NAME.test(answer.message ?? "") || !usesLength(expression)) {
    return answer;
  }
  if (/[\p{L}\p{N}_>]\s*\(/u.test(expression.replace(LITERALS, ""))) {
    return answer; // It calls a method, which must not run a second time.
  }
  const replaced = await replaceLengths(request, args.frameId, expression);
  if (typeof replaced !== "string") {
    return replaced;
  }
  return replaced === expression ? answer : request("evaluate", { ...args, expression: replaced });
}

/** The expression with a number for every length that is one, or what went wrong. */
async function replaceLengths(request: DapRequest, frameId: number | undefined, expression: string): Promise<string | DapAnswer> {
  let result = "";
  let end = 0;
  for (const match of expression.matchAll(LENGTHS)) {
    if (match[1] === undefined) {
      continue;
    }
    // An index may contain a length itself: words[words.Length - 1].Length
    const path = await replaceLengths(request, frameId, match[1]);
    const length = typeof path === "string" ? await lengthOf(request, frameId, path) : path;
    if (typeof length === "object") {
      return length;
    }
    result += expression.slice(end, match.index) + (length ?? match[0]);
    end = match.index + match[0].length;
  }
  return result + expression.slice(end);
}

async function lengthOf(request: DapRequest, frameId: number | undefined, path: string): Promise<string | undefined | DapAnswer> {
  const { success, body } = await request("evaluate", { expression: path, frameId });
  const type = String(body?.type);
  if (!success || (type !== "string" && !type.endsWith("]"))) {
    return undefined;
  }
  if (body?.result === "null") {
    return { success: false, message: `error: '${path}' is null` };
  }
  if (type !== "string") {
    return arrayLength(String(body?.result))?.toString();
  }
  // Not counted in the text: netcoredbg cuts that off at a \0.
  const length = await request("evaluate", { expression: `${path}.get_Length()`, frameId });
  return length.success ? String(length.body?.result) : undefined;
}
