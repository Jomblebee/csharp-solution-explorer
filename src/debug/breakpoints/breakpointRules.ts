// Reads what VS Code lets the user type into a breakpoint: a hit count and a log message.

const HIT_CONDITION = /^\s*(==?|>=|>|<=|<|%)?\s*(\d+)\s*$/;

/** Whether the program stops at a hit, given how many there have been, this one included. */
export type HitCondition = (hits: number) => boolean;

/** Undefined when the text is no hit condition. A plain number means that hit only, as in Visual Studio. */
export function parseHitCondition(text: string): HitCondition | undefined {
  const match = HIT_CONDITION.exec(text);
  if (!match) {
    return undefined;
  }
  const count = Number(match[2]);
  switch (match[1]) {
    case ">":
      return (hits) => hits > count;
    case ">=":
      return (hits) => hits >= count;
    case "<":
      return (hits) => hits < count;
    case "<=":
      return (hits) => hits <= count;
    case "%":
      return count === 0 ? undefined : (hits) => hits % count === 0;
    default:
      return (hits) => hits === count;
  }
}

export const hitConditionError = (text: string): string =>
  `'${text}' is not a hit count. Use a number such as 5, or ==5, >5, >=5, <5, <=5 or %5 (every fifth hit).`;

export interface LogPart {
  text: string;
  /** `text` is an expression to evaluate. */
  expression: boolean;
}

/** Splits a log message at its `{expressions}`; `\{` and `\}` are plain braces, and so is a `{` that is never closed. */
export function parseLogMessage(message: string): LogPart[] {
  const parts: LogPart[] = [];
  let text = "";
  for (let i = 0; i < message.length; i++) {
    if (message[i] === "\\" && (message[i + 1] === "{" || message[i + 1] === "}")) {
      text += message[++i];
      continue;
    }
    const end = message[i] === "{" ? closingBrace(message, i) : undefined;
    const expression = end === undefined ? "" : message.slice(i + 1, end).trim();
    if (end === undefined || expression === "") {
      text += message[i];
      continue;
    }
    parts.push({ text, expression: false }, { text: expression, expression: true });
    text = "";
    i = end;
  }
  parts.push({ text, expression: false });
  return parts.filter((part) => part.text !== "");
}

/** The brace that closes the one at `start`, past nested braces and past those in string and character literals. */
function closingBrace(message: string, start: number): number | undefined {
  let depth = 0;
  let quote = "";
  for (let i = start; i < message.length; i++) {
    const char = message[i];
    if (quote) {
      if (char === "\\") {
        i++;
      } else if (char === quote) {
        quote = "";
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "{") {
      depth++;
    } else if (char === "}" && --depth === 0) {
      return i;
    }
  }
  return undefined;
}
