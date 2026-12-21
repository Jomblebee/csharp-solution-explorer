// The Error List stays quick with as many entries as a large repository produces: its webview runs
// in a headless Chrome (scripts/errorList/harness.html) with 50,000 made-up entries, and every step
// a user takes (sorting, toggles, search, grouping, a refresh) must finish within a budget and keep
// only a screenful of rows in the page.
//
// The row count does not depend on the machine; the budget is set well above what a developer
// machine needs, so a slower CI runner passes too, but a list that draws every row (seconds per
// step) does not. Each step's time goes to the test's output, so a CI log shows how much room is
// left. For a before/after comparison: npm run bench:error-list.
//
// Needs Chrome or Chromium (CHROME_PATH names another): skipped without one, except in CI, where
// GitHub's runners have Chrome and a missing one is a failure.

import { after, before, describe, it, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { findChrome, HarnessBrowser, HarnessRun, medianRun, openHarness } from "../../scripts/errorList/chromeHarness.js";

const ENTRIES = 50_000;
const RUNS = 3;
/**
 * Per step, median of the runs. A developer machine needs under 50 ms and a GitHub runner, 4 to 5
 * times slower, about 200 ms; the old list took 2 to 4 s. The margin keeps a busy runner green.
 */
const BUDGET_MS = 500;
/** A screenful of rows and the buffer around it, never one row per entry. */
const MAX_ROWS_IN_DOM = 300;

const chrome = findChrome();
const skip = !chrome && !process.env.CI ? "no Chrome or Chromium on this machine (set CHROME_PATH)" : false;

describe("Error List performance with 50,000 entries", { skip, timeout: 300_000 }, () => {
  let browser: HarnessBrowser;
  let run: HarnessRun;

  before(async () => {
    browser = await openHarness(chrome);
    const runs: HarnessRun[] = [];
    for (let i = 0; i < RUNS; i++) {
      runs.push(await browser.run(ENTRIES));
    }
    run = medianRun(runs);
  });

  after(async () => {
    await browser?.close();
  });

  it("reports each step's time", (t: TestContext) => {
    const width = Math.max(...run.results.map((result) => result.step.length));
    for (const result of run.results) {
      t.diagnostic(`${result.step.padEnd(width)}  ${result.ms.toFixed(1).padStart(7)} ms  ${String(result.rowsInDom).padStart(4)} rows`);
    }
    const slowest = run.results.reduce((a, b) => (b.ms > a.ms ? b : a));
    t.diagnostic(`slowest: ${slowest.step}, ${slowest.ms} ms of ${BUDGET_MS} ms (median of ${RUNS} runs)`);
  });

  it("keeps only a screenful of rows in the page, whatever the step", () => {
    const tooMany = run.results.filter((result) => result.rowsInDom > MAX_ROWS_IN_DOM);
    assert.deepEqual(
      tooMany.map((result) => `${result.step}: ${result.rowsInDom} rows`),
      [],
      `at most ${MAX_ROWS_IN_DOM} table rows in the page`,
    );
  });

  it(`finishes every step within ${BUDGET_MS} ms`, () => {
    const slow = run.results.filter((result) => result.ms > BUDGET_MS);
    assert.deepEqual(
      slow.map((result) => `${result.step}: ${result.ms} ms`),
      [],
      `every step within ${BUDGET_MS} ms (median of ${RUNS} runs)`,
    );
  });
});
