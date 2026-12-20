// A small test harness for the integration suite: it runs inside the Extension Development Host,
// where no test framework is loaded. Tests run one after another, each with its own time limit;
// a failure is reported and the next test still runs.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import * as path from "node:path";

/**
 * The workspace a VS Code start of the runner opens (see runIntegration.ts): `several` is the
 * TaskFlow sample with its three solutions and runs most tests, `single` a copy with only
 * TaskFlow.slnx, `mscsharp` Microsoft's slnWithCsproj test asset for the tests ported from
 * dotnet/vscode-csharp (suite/vscode-csharp/).
 */
export type Scenario = "several" | "single" | "mscsharp";

export interface IntegrationTest {
  name: string;
  scenario: Scenario;
  /** Upper bound for this test; the first language-server test includes the server download. */
  timeoutMs: number;
  run: () => Promise<void>;
  /** Why the test is skipped; set, it is listed but not run. */
  skip?: string;
  /**
   * A test later tests of its scenario depend on (the language server has loaded): it runs whenever
   * its scenario runs, also when `CSE_IT_GREP` selects other tests, so a single test is not started
   * against a server that is still loading.
   */
  setup?: boolean;
}

const tests: IntegrationTest[] = [];

/** Registers a test of the `several` scenario, where most tests run. */
export function test(name: string, timeoutMs: number, run: () => Promise<void>): void {
  tests.push({ name, scenario: "several", timeoutMs, run });
}

/** Registers a test that runs in the given scenario's VS Code start. */
export function scenarioTest(scenario: Scenario, name: string, timeoutMs: number, run: () => Promise<void>): void {
  tests.push({ name, scenario, timeoutMs, run });
}

/**
 * Registers a setup test of the given scenario (see {@link IntegrationTest.setup}): it runs in order
 * like any other test, and also when `CSE_IT_GREP` does not match its name.
 */
export function scenarioSetup(scenario: Scenario, name: string, timeoutMs: number, run: () => Promise<void>): void {
  tests.push({ name, scenario, timeoutMs, run, setup: true });
}

/**
 * The tests one VS Code start runs, in registration order: those of `scenario` whose name contains
 * `grep` (all of them when `grep` is empty), plus the scenario's setup tests.
 */
export function selectTests<T extends Pick<IntegrationTest, "name" | "scenario" | "setup">>(
  all: readonly T[],
  grep: string,
  scenario: string,
): T[] {
  return all.filter((t) => t.scenario === scenario && (grep === "" || t.setup === true || t.name.includes(grep)));
}

/** Registers a test of the given scenario that is listed as skipped, with the reason, and not run. */
export function skippedScenarioTest(scenario: Scenario, name: string, reason: string, run: () => Promise<void>): void {
  tests.push({ name, scenario, timeoutMs: 0, run, skip: reason });
}

export async function runAll(grep: string, scenario: string): Promise<void> {
  const selected = selectTests(tests, grep, scenario);
  const failures: string[] = [];
  let skipped = 0;
  for (const t of selected) {
    if (t.skip !== undefined) {
      console.log(`  - ${t.name} (skipped: ${t.skip})`);
      skipped++;
      continue;
    }
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        t.run(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`timed out after ${t.timeoutMs} ms`)), t.timeoutMs);
        }),
      ]);
      console.log(`  ✔ ${t.name} (${Date.now() - started} ms)`);
    } catch (error) {
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      console.log(`  ✘ ${t.name} (${Date.now() - started} ms)\n      ${message.replace(/\n/g, "\n      ")}`);
      failures.push(t.name);
    } finally {
      clearTimeout(timer);
    }
  }
  const skippedText = skipped > 0 ? `, ${skipped} skipped` : "";
  console.log(`\n${selected.length - skipped - failures.length} passed, ${failures.length} failed${skippedText}`);
  if (failures.length > 0) {
    throw new Error(`Failed: ${failures.join(", ")}`);
  }
}

/** Polls `probe` until it returns a value other than `undefined`, or fails with `what`. */
export async function waitFor<T>(what: string, timeoutMs: number, probe: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value !== undefined) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    if (Date.now() > deadline) {
      const detail = lastError instanceof Error ? ` (last error: ${lastError.message})` : "";
      throw new Error(`Gave up waiting for ${what} after ${timeoutMs} ms${detail}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** The text an output channel has written so far, read from its log file in this run's logs. */
export function outputChannelText(channel: string): string {
  const logs = process.env.CSE_IT_LOGS ?? "";
  const matches: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (entry.endsWith(`-${channel}.log`) || entry === `${channel}.log`) {
        matches.push(full);
      }
    }
  };
  if (logs !== "" && existsSync(logs)) {
    walk(logs);
  }
  return matches.map((file) => readFileSync(file, "utf8")).join("\n");
}
