// @ts-check
// Made-up Error List entries in the numbers a large repository produces, and the benchmark that
// times what users do with them: the first draw, a refresh from the host, sorting, the severity
// toggles, search, grouping, a column filter and selecting a row. Each step is timed from the action
// until the browser has laid the table out (script, style and layout), to a tenth of a millisecond;
// painting follows and is not counted (it waits for the next frame, which would round every step up
// to 16 or 33 ms).
//
// Opened by hand (harness.html?n=50000) it loads the entries, so the list can be tried with the mouse.

(function () {
  "use strict";

  /** A small seeded generator, so every run draws the same entries. */
  function random(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Codes as a .NET repository with analyzers on reports them, with their usual severities.
  const RULES = [
    ["CS0103", "error", "The name '{name}' does not exist in the current context", "csharp"],
    ["CS0246", "error", "The type or namespace name '{Type}' could not be found (are you missing a using directive or an assembly reference?)", "csharp"],
    ["CS8618", "warning", "Non-nullable property '{Name}' must contain a non-null value when exiting constructor. Consider adding the 'required' modifier or declaring the property as nullable.", "csharp"],
    ["CS8602", "warning", "Dereference of a possibly null reference.", "csharp"],
    ["CS8604", "warning", "Possible null reference argument for parameter '{name}' in '{Type}.{Name}(string {name})'.", "csharp"],
    ["CS0168", "warning", "The variable '{name}' is declared but never used", "csharp"],
    ["CS0618", "warning", "'{Type}.{Name}()' is obsolete: 'Use {Name}Async instead.'", "csharp"],
    ["CS1591", "warning", "Missing XML comment for publicly visible type or member '{Type}.{Name}'", "csharp"],
    ["CA1822", "message", "Member '{Name}' does not access instance data and can be marked as static", "csharp"],
    ["CA2007", "warning", "Consider calling ConfigureAwait on the awaited task", "csharp"],
    ["CA1848", "message", "For improved performance, use the LoggerMessage delegates instead of calling 'LoggerExtensions.LogInformation(ILogger, string?, params object?[])'", "csharp"],
    ["CA1062", "warning", "In externally visible method '{Type}.{Name}({Type} {name})', validate parameter '{name}' is non-null before using it.", "csharp"],
    ["CA1305", "message", "The behavior of 'int.ToString()' could vary based on the current user's locale settings. Replace this call in '{Type}.{Name}()' with a call to 'int.ToString(IFormatProvider?)'.", "csharp"],
    ["IDE0059", "message", "Unnecessary assignment of a value to '{name}'", "csharp"],
    ["IDE0005", "message", "Using directive is unnecessary.", "csharp"],
    ["IDE0290", "message", "Use primary constructor", "csharp"],
    ["IDE1006", "message", "Naming rule violation: These words must begin with upper case characters: {name}", "csharp"],
    ["NU1603", "warning", "{Type} depends on Newtonsoft.Json (>= 13.0.1) but Newtonsoft.Json 13.0.1 was not found. An approximate best match of Newtonsoft.Json 13.0.3 was resolved.", "MSBuild"],
  ];
  const WORDS = ["Order", "Customer", "Invoice", "Payment", "Shipment", "Catalog", "Account", "Report", "Session", "Token", "Inventory", "Pricing", "Audit", "Search", "Billing", "Identity"];
  const PARTS = ["Service", "Repository", "Controller", "Handler", "Validator", "Mapper", "Factory", "Client", "Options", "Dto", "Query", "Command"];

  /**
   * Entries as the extension sends them (src/errorList/errorListEntries.ts), already in Visual
   * Studio's order, spread over `projects` projects with about 20 entries per file.
   *
   * @param {number} n @param {number} [seed]
   */
  function makeEntries(n, seed = 1) {
    const next = random(seed);
    const pick = (/** @type {any[]} */ list) => list[Math.floor(next() * list.length)];
    const projects = Math.max(5, Math.round(n / 250));
    const files = Math.max(20, Math.round(n / 20));
    const projectNames = Array.from({ length: projects }, (_, i) => `Contoso.${pick(WORDS)}.${pick(["Api", "Core", "Domain", "Infrastructure", "Tests", "Worker"])}${i}`);
    const fileList = Array.from({ length: files }, (_, i) => {
      const project = projectNames[i % projects];
      const name = `${pick(WORDS)}${pick(PARTS)}${i}.cs`;
      const folder = `src/${project}/${pick(["Features", "Services", "Models", "Data", "Endpoints"])}/${pick(WORDS)}`;
      return { project, name, folder, fsPath: `/repo/${folder}/${name}` };
    });
    const entries = [];
    for (let i = 0; i < n; i++) {
      // Errors are rare in a repository that builds; most entries are warnings and messages.
      const roll = next();
      const candidates = RULES.filter(([, severity]) => (roll < 0.02 ? severity === "error" : roll < 0.45 ? severity === "warning" : severity === "message"));
      const [code, severity, template, tool] = pick(candidates);
      const file = pick(fileList);
      const description = template
        .replace(/\{Type\}/g, () => `${pick(WORDS)}${pick(PARTS)}`)
        .replace(/\{Name\}/g, () => `${pick(["Get", "Create", "Update", "Delete", "Find", "Map"])}${pick(WORDS)}`)
        .replace(/\{name\}/g, () => pick(WORDS).toLowerCase());
      const line = 1 + Math.floor(next() * 400);
      const column = 1 + Math.floor(next() * 40);
      const uri = `file://${file.fsPath}`;
      const fromBuild = tool === "MSBuild";
      entries.push({
        id: [uri, line - 1, column - 1, code, severity, fromBuild ? "b" : "l", description].join("\u0000"),
        severity,
        code,
        helpUrl: `https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/${code.toLowerCase()}`,
        description,
        project: file.project,
        file: file.name,
        fsPath: file.fsPath,
        uri,
        line,
        column,
        category: code.startsWith("CS") ? "Compiler" : code.startsWith("IDE") ? "Style" : code.startsWith("NU") ? "NuGet" : "Design",
        tool: fromBuild ? "MSBuild" : "csharp",
        path: file.folder,
        fromBuild,
        canSuppress: severity !== "error",
      });
    }
    const rank = { error: 0, warning: 1, message: 2 };
    entries.sort(
      (a, b) =>
        rank[a.severity] - rank[b.severity] ||
        a.project.localeCompare(b.project) ||
        a.file.localeCompare(b.file) ||
        a.fsPath.localeCompare(b.fsPath) ||
        a.line - b.line ||
        a.column - b.column,
    );
    return entries;
  }

  /**
   * Packs entries as the extension does (packEntries in src/errorList/errorListEntries.ts, whose unit
   * test checks that media/errorList/packedEntries.js unpacks them unchanged).
   */
  function pack(/** @type {any[]} */ entries) {
    /** @type {any[][]} */ const files = [];
    /** @type {any[][]} */ const rules = [];
    /** @type {string[]} */ const tools = [];
    const index = (/** @type {Map<string, number>} */ map, /** @type {string} */ key, /** @type {any[]} */ list, /** @type {any} */ value) => {
      let i = map.get(key);
      if (i === undefined) {
        i = list.push(value) - 1;
        map.set(key, i);
      }
      return i;
    };
    const fileIndex = new Map();
    const ruleIndex = new Map();
    const toolIndex = new Map();
    const severity = { error: 0, warning: 1, message: 2 };
    /** @type {any[]} */ const rows = [];
    for (const e of entries) {
      rows.push(
        e.id,
        index(fileIndex, `${e.uri}\u0000${e.project}\u0000${e.path}`, files, [e.uri, e.fsPath, e.file, e.project, e.path]),
        index(ruleIndex, `${e.code}\u0000${e.helpUrl ?? ""}\u0000${e.category}`, rules, [e.code, e.helpUrl ?? null, e.category]),
        index(toolIndex, e.tool, tools, e.tool),
        /** @type {any} */ (severity)[e.severity],
        e.line,
        e.column,
        e.description,
        (e.fromBuild ? 1 : 0) | (e.canSuppress ? 2 : 0),
      );
    }
    return { files, rules, tools, rows };
  }

  /** Hands entries to the list as the extension does, synchronously, so the step can be timed. */
  function sendEntries(/** @type {any[]} */ entries) {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "entries", packed: pack(entries), source: "all" } }));
  }

  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

  /** Lays the page out now and returns how long that took: the part of a step after its script. */
  function layoutNow() {
    const start = performance.now();
    void document.body.offsetHeight;
    return performance.now() - start;
  }

  /** Waits until the browser drew a frame, so the next step starts from a quiet page. */
  async function settled() {
    void document.body.offsetHeight;
    await frame();
    await frame();
  }

  // How long the last timer callback ran: the list's search redraws from a debounce timer.
  const timers = { last: 0 };
  const setTimeoutOriginal = window.setTimeout;
  // @ts-ignore — same signature, the callback timed
  window.setTimeout = (/** @type {Function} */ callback, /** @type {number} */ delay, /** @type {any[]} */ ...args) =>
    setTimeoutOriginal(() => {
      const start = performance.now();
      callback(...args);
      timers.last = performance.now() - start;
    }, delay);

  /** Waits for the table body to change, for steps that redraw after a debounce. */
  function nextRedraw() {
    const body = /** @type {Element} */ (document.querySelector("tbody"));
    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        observer.disconnect();
        resolve(undefined);
      });
      observer.observe(body, { childList: true });
    });
  }

  const $ = (/** @type {string} */ selector) => /** @type {HTMLElement} */ (document.querySelector(selector));

  function click(/** @type {HTMLElement} */ target, shiftKey = false) {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey }));
  }

  /** Picks an entry in the header's right-click menu (Group By, Columns). */
  function headerMenu(/** @type {string} */ label) {
    $("thead tr").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 40 }));
    const item = [...document.querySelectorAll(".header-menu .menu-item")].find((button) => button.textContent?.endsWith(label));
    click(/** @type {HTMLElement} */ (item));
  }

  async function typeSearch(/** @type {string} */ text) {
    const input = /** @type {HTMLInputElement} */ ($("input.search"));
    input.value = text;
    const redraw = nextRedraw();
    input.dispatchEvent(new Event("input"));
    await redraw;
  }

  /** The counts on the severity toggles ("12 Errors", …). */
  function toggleCounts() {
    const count = (/** @type {string} */ severity) => Number(/^\d+/.exec($(`button.toggle.${severity}`).textContent || "")?.[0] ?? NaN);
    return { error: count("error"), warning: count("warning"), message: count("message") };
  }

  /** The entry rows in the page (not groups, not spacers). */
  const dataRows = () => /** @type {HTMLElement[]} */ ([...document.querySelectorAll("tbody tr[data-id]")]);

  /** The text of a column's cell in the first entry row. @param {string} className */
  const firstCell = (className) => dataRows()[0]?.querySelector(`td.${className}`)?.textContent ?? "";

  /**
   * Times each step against `n` entries, and checks after each that the list shows what it should
   * (counts, rows, order): a step that draws nothing would otherwise look fast. Search runs after the
   * list's 150 ms debounce, so its time starts when the debounce ends.
   *
   * @param {number} n
   */
  async function runBenchmark(n) {
    const entries = makeEntries(n);
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const sortedCodes = [...new Set(entries.map((entry) => entry.code))].sort(collator.compare);
    const sortedProjects = [...new Set(entries.map((entry) => entry.project))].sort(collator.compare);
    const matching = entries.filter((entry) =>
      [entry.code, entry.description, entry.project, entry.file, entry.category, entry.tool, entry.path, String(entry.line)].some((text) =>
        text.toLowerCase().includes("order"),
      ),
    ).length;
    /** @type {{ step: string, ms: number, rowsInDom: number }[]} */
    const results = [];
    /** The table rows the page holds after a step: what it has to lay out and keep in memory. */
    const rowsInDom = () => document.querySelectorAll("tbody tr").length;
    /** @param {string} step @param {number} ms */
    const record = (step, ms) => results.push({ step, ms: Math.round(ms * 10) / 10, rowsInDom: rowsInDom() });
    /** @param {string} step @param {boolean} ok @param {string} what */
    const expect = (step, ok, what) => {
      if (!ok) {
        throw new Error(`After "${step}" the list shows the wrong thing: ${what}`);
      }
    };
    /** Every entry counted and some drawn; `total` is how many the toggles should count. @param {string} step @param {number} [total] */
    const expectShown = (step, total = n) => {
      const counts = toggleCounts();
      const sum = counts.error + counts.warning + counts.message;
      expect(step, sum === total, `the toggles count ${sum} entries, expected ${total}`);
      expect(step, dataRows().length > 0, "no entry rows in the table");
    };
    /**
     * @param {string} step @param {() => unknown} action
     * @param {() => void} [check] what the list must show afterwards; by default every entry, drawn
     */
    const time = async (step, action, check = () => expectShown(step)) => {
      const start = performance.now();
      await action();
      record(step, performance.now() - start + layoutNow());
      check();
      await settled();
    };

    await time("first draw", () => sendEntries(entries));
    await time("refresh from the host (same entries)", () => sendEntries(entries.map((entry) => ({ ...entry }))));
    await time("hide warnings", () => click($("button.toggle.warning")), () => {
      expectShown("hide warnings");
      expect("hide warnings", !document.querySelector("tbody tr.warning[data-id]"), "warning rows are still drawn");
    });
    await time("show warnings", () => click($("button.toggle.warning")), () => {
      expectShown("show warnings");
      // Errors come first and fill the screen: the warnings must be in the list, after them.
      const rows = /** @type {HTMLElement} */ ($(".scroller")).scrollHeight / 22;
      expect("show warnings", rows >= toggleCounts().error + toggleCounts().warning, `room for ${Math.round(rows)} rows, not the errors and warnings`);
    });
    await time("sort by Code", () => click($('th[data-column="code"]')), () => {
      expectShown("sort by Code");
      expect("sort by Code", firstCell("code") === sortedCodes[0], `first code ${firstCell("code")}, expected ${sortedCodes[0]}`);
    });
    await time("sort by Code descending", () => click($('th[data-column="code"]')), () => {
      expectShown("sort by Code descending");
      const last = sortedCodes[sortedCodes.length - 1];
      expect("sort by Code descending", firstCell("code") === last, `first code ${firstCell("code")}, expected ${last}`);
    });
    await time("sort by Description", () => click($('th[data-column="description"]')));
    await time("Shift+click: then by File", () => click($('th[data-column="file"]'), true));
    await time("sort by Line", () => click($('th[data-column="line"]')), () => {
      expectShown("sort by Line");
      expect("sort by Line", firstCell("line") === "1", `first line ${firstCell("line")}, expected 1`);
    });
    await time("reset sort (Visual Studio's order)", () => headerMenu("Reset Sort"), () => {
      expectShown("reset sort");
      expect("reset sort", dataRows()[0]?.dataset.id === entries[0].id, "the first row is not the extension's first entry");
    });
    await time("select a row", () => click($("tbody tr[data-id]")), () => {
      expect("select a row", Boolean(document.querySelector("tbody tr.selected[data-id]")), "no row is selected");
    });
    await time("open the Project filter", () => click($('th[data-column="project"] .filter')), () => {
      const values = document.querySelectorAll(".filter-popup .filter-list input").length;
      expect("open the Project filter", values === sortedProjects.length, `${values} projects to filter, expected ${sortedProjects.length}`);
    });
    await time("close the filter", () => document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), () => {
      expect("close the filter", !document.querySelector(".filter-popup"), "the filter is still open");
    });
    // Search redraws after a debounce: its time is the debounced redraw's, then the layout.
    await typeSearch("order");
    record("search 'order'", timers.last + layoutNow());
    expectShown("search 'order'", matching);
    await settled();
    await typeSearch("");
    record("clear the search", timers.last + layoutNow());
    expectShown("clear the search");
    await settled();
    await time("show the Column column", () => headerMenu("Column"), () => {
      expectShown("show the Column column");
      expect("show the Column column", Boolean(document.querySelector('th[data-column="column"]')), "no Column header");
    });
    await time("group by Project", () => headerMenu("Project"), () => {
      expectShown("group by Project");
      const first = document.querySelector("tbody tr.group .group-label strong")?.textContent;
      expect("group by Project", first === sortedProjects[0], `first group ${first}, expected ${sortedProjects[0]}`);
    });
    await time("no grouping", () => headerMenu("No Grouping"), () => {
      expectShown("no grouping");
      expect("no grouping", !document.querySelector("tbody tr.group"), "group rows are still drawn");
    });
    return { n, domNodes: document.getElementsByTagName("*").length, results };
  }

  // @ts-ignore — the runner calls this through the DevTools protocol.
  window.runBenchmark = runBenchmark;

  const n = Number(new URLSearchParams(location.search).get("n"));
  if (n > 0) {
    const start = performance.now();
    sendEntries(makeEntries(n));
    void settled().then(() => console.log(`${n} entries drawn in ${Math.round(performance.now() - start)} ms`));
  }
})();
