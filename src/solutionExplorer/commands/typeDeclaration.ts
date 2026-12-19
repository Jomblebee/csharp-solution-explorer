// Finds where a C# file declares a type of a given name, so renaming `OrderService.cs` can offer to
// rename `class OrderService` too (Visual Studio's "rename the code element as well?"). Free of
// `vscode` imports so the rules are unit-testable without an extension host.

const CSHARP_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Whether `name` can be a C# type name (no verbatim `@`, no generic arity). */
export function isCsharpTypeName(name: string): boolean {
  return CSHARP_IDENTIFIER.test(name);
}

/**
 * Replaces comments and string/char literals with spaces of the same length, so a search over the
 * result never matches inside them and every offset still points at the same place in `text`.
 */
export function blankCommentsAndStrings(text: string): string {
  const out = text.split("");
  let i = 0;
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to && k < out.length; k++) {
      if (out[k] !== "\n" && out[k] !== "\r") {
        out[k] = " ";
      }
    }
  };
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      const stop = end < 0 ? text.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '"' || c === "'" || ((c === "@" || c === "$") && (next === '"' || text[i + 2] === '"'))) {
      const start = i;
      let verbatim = false;
      while (text[i] === "@" || text[i] === "$") {
        verbatim ||= text[i] === "@";
        i++;
      }
      const quote = text[i];
      // Raw string literal: three or more quotes, closed by the same run.
      if (quote === '"' && text.startsWith('"""', i)) {
        let run = 0;
        while (text[i + run] === '"') {
          run++;
        }
        const close = text.indexOf('"'.repeat(run), i + run);
        const stop = close < 0 ? text.length : close + run;
        blank(start, stop);
        i = stop;
        continue;
      }
      i++;
      while (i < text.length) {
        if (!verbatim && text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          if (verbatim && text[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        if (!verbatim && text[i] === "\n") {
          break; // unterminated ordinary literal: stop at the line end
        }
        i++;
      }
      blank(start, i);
    } else {
      i++;
    }
  }
  return out.join("");
}

/**
 * The offset of `name` in the first declaration `class|interface|struct|enum|record [class|struct] name`
 * outside comments and strings, or undefined when the file declares no type of that name.
 */
export function findTypeDeclaration(text: string, name: string): number | undefined {
  if (!isCsharpTypeName(name)) {
    return undefined;
  }
  const code = blankCommentsAndStrings(text);
  const pattern = new RegExp(`\\b(?:class|interface|struct|enum|record(?:\\s+(?:class|struct))?)\\s+(${name})\\b`, "g");
  const match = pattern.exec(code);
  if (!match) {
    return undefined;
  }
  return match.index + match[0].length - name.length;
}
