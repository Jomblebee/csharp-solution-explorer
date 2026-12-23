// What `npm run pr:check` consists of: the parts, the command line and the summary. Pure: no IO,
// unit-tested; run.ts does the work.

export type Part = "types" | "lint" | "unit" | "notices" | "codeql" | "integration" | "ui" | LinuxPart;
export type LinuxPart = "linux:unit" | "linux:integration" | "linux:ui" | "linux:vsix";

/** The order they run in: what is quick and fails most often comes first. */
export const PARTS: readonly Part[] = [
  "types",
  "lint",
  "unit",
  "notices",
  "codeql",
  "integration",
  "ui",
  "linux:unit",
  "linux:integration",
  "linux:ui",
  "linux:vsix",
];

/** Names for several parts at once. */
const GROUPS: Record<string, readonly Part[]> = {
  quick: ["types", "lint", "unit", "notices"],
  local: ["integration", "ui"],
  linux: ["linux:unit", "linux:integration", "linux:ui", "linux:vsix"],
};

export interface Options {
  parts: Part[];
  /** The parts were named, so one that cannot run is a failure and not a gap. */
  chosen: boolean;
  /** Download what is missing without asking. */
  download: boolean;
  /** Scan every CodeQL language, not only those with changed files. */
  allLanguages: boolean;
  /** The commit to compare the CodeQL result with; unset: where the branch left main. */
  base?: string;
  /** CPUs of the Linux container. */
  cpus: number;
  /** Only the UI checks whose "area: name" contains this text. */
  uiFilter?: string;
}

/**
 * CPUs of the Linux container. GitHub's runners have four, each much slower than those of a current
 * laptop: with two of an Apple M chip the UI tests take about as long as there, and lose input as they do.
 */
export const DEFAULT_CPUS = 2;

export const USAGE = `npm run pr:check                     everything, in this order:
  ${PARTS.join(", ")}
npm run pr:check -- <part> ...       only these; also ${Object.keys(GROUPS).join(", ")}
  --download          download CodeQL or build the Linux image without asking
  --all-languages     CodeQL: also the languages without a changed file
  --base <commit>     CodeQL: compare with this commit instead of where the branch left main
  --ui <text>         ui, linux:ui: only the checks whose "area: name" contains the text
  --cpus <number>     linux: CPUs of the container (default ${DEFAULT_CPUS}, about as slow as GitHub's runner)`;

export function parseArgs(args: readonly string[]): Options {
  const options: Options = { parts: [], chosen: false, download: false, allLanguages: false, cpus: DEFAULT_CPUS };
  const wanted = new Set<Part>();
  const rest = [...args];
  const value = (flag: string): string => {
    const next = rest.shift();
    if (!next || next.startsWith("--")) {
      throw new Error(`${flag} needs a value\n\n${USAGE}`);
    }
    return next;
  };
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
    if (arg === "--download") {
      options.download = true;
    } else if (arg === "--all-languages") {
      options.allLanguages = true;
    } else if (arg === "--base") {
      options.base = value(arg);
    } else if (arg === "--ui") {
      options.uiFilter = value(arg);
    } else if (arg === "--cpus") {
      options.cpus = Number(value(arg));
      if (!(options.cpus > 0)) {
        throw new Error(`--cpus needs a number above 0\n\n${USAGE}`);
      }
    } else {
      const parts = Object.hasOwn(GROUPS, arg) ? GROUPS[arg] : PARTS.filter((part) => part === arg);
      if (parts.length === 0) {
        throw new Error(`Unknown argument "${arg}"\n\n${USAGE}`);
      }
      parts.forEach((part) => wanted.add(part));
    }
  }
  options.chosen = wanted.size > 0;
  options.parts = PARTS.filter((part) => !options.chosen || wanted.has(part));
  return options;
}

/**
 * `gap`: could not run here although it should (Docker or CodeQL missing). `skipped`: nothing to do.
 */
export type State = "ok" | "failed" | "gap" | "skipped";

export interface Result {
  part: string;
  state: State;
  seconds?: number;
  /** One line: what was found, or why it did not run. */
  note?: string;
}

export function summary(results: readonly Result[]): string {
  const marks: Record<State, string> = { ok: "✔", failed: "✘", gap: "!", skipped: "-" };
  const width = Math.max(...results.map((r) => r.part.length));
  const lines = results.map((r) => {
    const time = r.seconds === undefined ? "" : duration(r.seconds);
    return `${marks[r.state]} ${r.part.padEnd(width)}  ${time.padStart(7)}  ${r.note ?? ""}`.trimEnd();
  });
  const names = (state: State): string => results.filter((r) => r.state === state).map((r) => r.part).join(", ");
  const verdict = names("failed")
    ? `Failed: ${names("failed")}`
    : names("gap")
      ? `Incomplete, not checked: ${names("gap")}`
      : "All passed.";
  return `${lines.join("\n")}\n\n${verdict}`;
}

/** 0: all passed, 1: something failed, 2: nothing failed, but a part could not run. */
export function exitCode(results: readonly Result[]): number {
  return results.some((r) => r.state === "failed") ? 1 : results.some((r) => r.state === "gap") ? 2 : 0;
}

export function duration(seconds: number): string {
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`;
}

/** What to show of the log of a failed part: the failed tests with their message, else its end. */
export function failureLines(log: string, limit = 40): string[] {
  const lines = log.trimEnd().split(/\r?\n/);
  const found: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(?:FAIL |✘ |✖ (?!failing tests)|failed: )/.test(lines[i])) {
      found.push(lines[i]);
      // The message belongs to it: the lines indented deeper than the test's own.
      const indent = lines[i].search(/\S/);
      for (let extra = 0; extra < 3 && lines[i + 1]?.trim() && lines[i + 1].search(/\S/) > indent; extra++) {
        found.push(lines[++i]);
      }
    }
  }
  return found.length > 0 ? found.slice(0, limit) : lines.slice(-limit);
}

/** The results of the steps in the Linux container, from the marker lines of linux/run.sh. */
export function linuxResults(log: string, asked: readonly LinuxPart[]): Result[] {
  const seen = new Map<string, Result>();
  for (const [, name, state, seconds] of log.matchAll(/^::pr-check ([a-z]+) (ok|failed) (\d+)\r?$/gm)) {
    seen.set(`linux:${name}`, { part: `linux:${name}`, state: state as State, seconds: Number(seconds) });
  }
  const install = seen.get("linux:install");
  return asked.map(
    (part) => seen.get(part) ?? { part, state: "failed", note: install?.state === "failed" ? "npm ci failed" : "did not run to its end" },
  );
}

/** The log of one step in the Linux container. */
export function linuxStepLog(log: string, part: LinuxPart): string {
  const name = part.slice("linux:".length);
  const start = log.indexOf(`── ${name}: `);
  const end = log.indexOf(`::pr-check ${name} `, start);
  return start < 0 ? log : log.slice(start, end < 0 ? undefined : end);
}

/** The .NET SDK channel ("10.0") of the tests on GitHub, from integration.yml, its one home. */
export function dotnetChannel(workflow: string): string {
  const found = new Set([...workflow.matchAll(/^\s*dotnet-version: ["']?(\d+\.\d+)\.x["']?\s*$/gm)].map((m) => m[1]));
  if (found.size !== 1) {
    throw new Error(`integration.yml should name one .NET SDK (dotnet-version: 10.0.x), found: ${[...found].join(", ") || "none"}`);
  }
  return [...found][0];
}

/** The image the Dockerfile starts from, with the .NET channel filled in. */
export function baseImage(dockerfile: string, channel: string): string {
  const match = /^FROM (\S+)$/m.exec(dockerfile);
  if (!match) {
    throw new Error("The Dockerfile has no FROM line");
  }
  return match[1].replace("${DOTNET_CHANNEL}", channel);
}
