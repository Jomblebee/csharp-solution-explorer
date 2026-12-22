// @ts-check
// The Error List webview: Visual Studio's Error List as a table. The extension side
// (src/errorList/errorListView.ts) sends the rows of the chosen source and what the scopes need;
// this side filters (scope, severity toggles, search, column filters), sorts, groups and draws, and
// keeps the user's choices in the webview state, so they survive a reload.

(function () {
  "use strict";

  const { el, post, debounce, getState, setState } = window.CseDom;

  /** @typedef {{ id: string, severity: "error" | "warning" | "message", code: string, helpUrl?: string, description: string, project: string, file: string, fsPath: string, uri: string, line: number, column: number, category: string, tool: string, path: string, fromBuild: boolean, canSuppress: boolean }} Entry */
  /** @typedef {{ key: string, label: string, width: number, filterable: boolean, numeric?: boolean, optional: boolean }} ColumnSpec */
  /** @typedef {{ column: string, descending: boolean }} SortKey */

  /** Every column, in Visual Studio's order. Description has no width: it takes the room the others leave. */
  /** @type {ColumnSpec[]} */
  const COLUMNS = [
    { key: "severity", label: "", width: 28, filterable: false, optional: false },
    { key: "code", label: "Code", width: 90, filterable: true, optional: true },
    { key: "description", label: "Description", width: 0, filterable: false, optional: false },
    { key: "category", label: "Category", width: 120, filterable: true, optional: true },
    { key: "project", label: "Project", width: 170, filterable: true, optional: true },
    { key: "path", label: "Path", width: 220, filterable: true, optional: true },
    { key: "file", label: "File", width: 180, filterable: true, optional: true },
    { key: "line", label: "Line", width: 60, filterable: false, numeric: true, optional: true },
    { key: "column", label: "Column", width: 64, filterable: false, numeric: true, optional: true },
    { key: "tool", label: "Tool", width: 110, filterable: true, optional: true },
  ];
  const DEFAULT_VISIBLE = { code: true, project: true, file: true, line: true, column: false, category: false, tool: false, path: false };
  const GROUP_LABELS = { severity: "Severity", code: "Code", project: "Project", file: "File", category: "Category", tool: "Tool" };
  const SEVERITY_RANK = { error: 0, warning: 1, message: 2 };
  const SEVERITY_NAME = { error: "Error", warning: "Warning", message: "Message" };
  const SCOPES = [
    ["solution", "Entire Solution"],
    ["open", "Open Documents"],
    ["project", "Current Project"],
    ["document", "Current Document"],
    ["changed", "Changed Documents"],
  ];
  const SOURCES = [
    ["all", "Build + IntelliSense"],
    ["build", "Build Only"],
    ["live", "IntelliSense Only"],
  ];
  /** Description below this keeps the table from squeezing it away in a narrow panel. */
  const MIN_DESCRIPTION = 200;

  const saved = getState() || {};
  const state = {
    scope: saved.scope || "solution",
    show: saved.show || { error: true, warning: true, message: true },
    search: saved.search || "",
    /** Sort keys, the first one first; Shift+click adds one, as in Visual Studio. */
    /** @type {SortKey[]} */
    sorts: saved.sorts || (saved.sort ? [saved.sort] : []),
    /** Values hidden by a column filter, per column: new values show up, like Visual Studio's filters. */
    /** @type {Record<string, string[]>} */
    hidden: saved.hidden || {},
    /** @type {Record<string, number>} */
    widths: saved.widths || {},
    /** @type {Record<string, boolean>} */
    visible: { ...DEFAULT_VISIBLE, ...(saved.visible || {}) },
    groupBy: saved.groupBy || "none",
    /** Collapsed groups, as "groupBy:value". */
    /** @type {string[]} */
    collapsed: saved.collapsed || [],
  };
  /** @type {Entry[]} */
  let entries = [];
  let source = "all";
  /** @type {{ activeFile?: string, activeFileName?: string, activeProject?: string, openFiles: string[], changedFiles: string[] }} */
  let scope = { openFiles: [], changedFiles: [] };
  /** The rows the user can reach, in the order shown (collapsed groups left out). */
  /** @type {Entry[]} */
  let shown = [];
  /** @type {Set<string>} */
  let selected = new Set();
  /** @type {string | undefined} */
  let anchor;

  function save() {
    setState({
      scope: state.scope,
      show: state.show,
      search: state.search,
      sorts: state.sorts,
      hidden: state.hidden,
      widths: state.widths,
      visible: state.visible,
      groupBy: state.groupBy,
      collapsed: state.collapsed,
    });
  }

  /** The columns shown, in order. */
  function columns() {
    return COLUMNS.filter((column) => !column.optional || state.visible[column.key]);
  }

  // ---- Toolbar ----

  const scopeSelect = /** @type {HTMLSelectElement} */ (
    el(
      "select",
      {
        class: "scope",
        title: "Which files the list shows",
        "aria-label": "Scope",
        onchange: () => {
          state.scope = scopeSelect.value;
          save();
          render();
        },
      },
      SCOPES.map(([value, label]) => el("option", { value, selected: value === state.scope }, [label])),
    )
  );
  /** @type {Record<string, HTMLButtonElement>} */
  const toggles = {};
  for (const severity of /** @type {const} */ (["error", "warning", "message"])) {
    toggles[severity] = /** @type {HTMLButtonElement} */ (
      el("button", {
        class: `toggle ${severity}`,
        "aria-pressed": String(state.show[severity]),
        onclick: () => {
          state.show[severity] = !state.show[severity];
          save();
          render();
        },
      })
    );
  }
  const sourceSelect = /** @type {HTMLSelectElement} */ (
    el(
      "select",
      {
        class: "source",
        title: "Where the entries come from",
        "aria-label": "Source",
        onchange: () => post({ type: "source", source: sourceSelect.value }),
      },
      SOURCES.map(([value, label]) => el("option", { value }, [label])),
    )
  );
  const searchInput = /** @type {HTMLInputElement} */ (
    el("input", { class: "search", type: "search", placeholder: "Search Error List", value: state.search, "aria-label": "Search Error List" })
  );
  searchInput.addEventListener(
    "input",
    debounce(() => {
      state.search = searchInput.value;
      save();
      render();
    }, 150),
  );
  const clearFilters = /** @type {HTMLButtonElement} */ (
    el(
      "button",
      {
        class: "clear-filters",
        title: "Show the values every column filter hides",
        onclick: () => {
          state.hidden = {};
          save();
          render();
        },
      },
      ["Clear filters"],
    )
  );

  const toolbar = el("div", { class: "toolbar" }, [
    scopeSelect,
    el("span", { class: "separator" }),
    toggles.error,
    toggles.warning,
    toggles.message,
    el("span", { class: "separator" }),
    sourceSelect,
    clearFilters,
    el("span", { class: "spacer" }),
    searchInput,
  ]);

  // ---- Table ----

  const colgroup = el("colgroup");
  const headRow = el("tr");
  const body = el("tbody");
  const table = el("table", { class: "grid", role: "grid", "aria-multiselectable": "true" }, [colgroup, el("thead", null, [headRow]), body]);
  const scroller = el("div", { class: "scroller", tabindex: "0" }, [table]);
  const empty = el("div", { class: "empty" });

  /** The columns last told to the extension, which copies them. */
  let toldColumns = "";

  function tellColumns() {
    const keys = JSON.stringify(columns().map((column) => column.key));
    if (keys !== toldColumns) {
      toldColumns = keys;
      // What Copy copies: the visible columns, as in Visual Studio.
      post({ type: "columns", columns: JSON.parse(keys) });
    }
  }

  function buildHeader() {
    const context = JSON.stringify({ preventDefaultContextMenuItems: true });
    colgroup.replaceChildren();
    headRow.replaceChildren();
    for (const column of columns()) {
      const children = [el("span", { class: "label", text: column.label }), el("span", { class: "sort-mark", "aria-hidden": "true" })];
      if (column.filterable) {
        children.push(
          el("button", {
            class: "filter",
            title: `Filter ${column.label}`,
            "aria-label": `Filter ${column.label}`,
            onclick: (/** @type {MouseEvent} */ event) => {
              event.stopPropagation();
              openFilter(column.key, /** @type {HTMLElement} */ (event.currentTarget));
            },
          }),
        );
      }
      const grip = el("span", { class: "grip", title: "Drag to resize, double-click to reset" });
      grip.addEventListener("mousedown", (event) => startResize(event, column.key));
      grip.addEventListener("dblclick", (event) => {
        event.stopPropagation();
        delete state.widths[column.key];
        save();
        applyWidths();
      });
      grip.addEventListener("click", (event) => event.stopPropagation());
      children.push(grip);
      headRow.appendChild(
        el(
          "th",
          {
            scope: "col",
            "data-column": column.key,
            "data-vscode-context": context,
            title: column.key === "severity" ? "Severity" : `Sort by ${column.label} (Shift+click adds it to the sort)`,
            onclick: (/** @type {MouseEvent} */ event) => sortBy(column.key, event.shiftKey),
          },
          children,
        ),
      );
      colgroup.appendChild(el("col", { "data-column": column.key }));
    }
    applyWidths();
    tellColumns();
  }

  function applyWidths() {
    let fixed = 0;
    for (const col of colgroup.children) {
      const key = /** @type {HTMLElement} */ (col).dataset.column || "";
      const column = COLUMNS.find((c) => c.key === key);
      const width = state.widths[key] || (column ? column.width : 100);
      /** @type {HTMLElement} */ (col).style.width = width ? `${width}px` : "";
      fixed += width || MIN_DESCRIPTION;
    }
    table.style.minWidth = `${fixed}px`;
  }

  /** @param {MouseEvent} event @param {string} key */
  function startResize(event, key) {
    event.preventDefault();
    event.stopPropagation();
    const col = /** @type {HTMLElement} */ (colgroup.querySelector(`col[data-column="${key}"]`));
    const startX = event.clientX;
    const startWidth = col.getBoundingClientRect().width;
    /** @param {MouseEvent} move */
    const onMove = (move) => {
      state.widths[key] = Math.max(24, Math.round(startWidth + move.clientX - startX));
      applyWidths();
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      save();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  /**
   * A click sorts by the column (ascending, descending, then Visual Studio's order again); Shift+click
   * adds the column to the sort or turns it the same way, as in Visual Studio.
   *
   * @param {string} column @param {boolean} add
   */
  function sortBy(column, add) {
    const index = state.sorts.findIndex((key) => key.column === column);
    const current = state.sorts[index];
    if (add) {
      if (!current) {
        state.sorts = [...state.sorts, { column, descending: false }];
      } else if (!current.descending) {
        state.sorts = state.sorts.map((key, i) => (i === index ? { column, descending: true } : key));
      } else {
        state.sorts = state.sorts.filter((_, i) => i !== index);
      }
    } else if (current && state.sorts.length === 1) {
      state.sorts = current.descending ? [] : [{ column, descending: true }];
    } else {
      state.sorts = [{ column, descending: false }];
    }
    save();
    render();
  }

  // ---- Column filters ----

  /** @type {HTMLElement | undefined} */
  let popup;

  function closeFilter() {
    popup?.remove();
    popup = undefined;
  }

  /** @param {string} key @param {HTMLElement} button */
  function openFilter(key, button) {
    if (popup) {
      closeFilter();
      return;
    }
    // The values of the rows the other filters leave, like Visual Studio's column filters.
    const values = [...new Set(filtered(key).map((entry) => valueOf(entry, key)))].sort((a, b) => a.localeCompare(b));
    const hidden = new Set(state.hidden[key] || []);
    /** @type {HTMLInputElement[]} */
    const boxes = [];
    const all = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox" }));
    const syncAll = () => {
      const checked = boxes.filter((box) => box.checked).length;
      all.checked = checked === boxes.length;
      all.indeterminate = checked > 0 && checked < boxes.length;
    };
    const apply = () => {
      const keep = new Set(hidden);
      for (const box of boxes) {
        if (box.checked) {
          keep.delete(box.value);
        } else {
          keep.add(box.value);
        }
      }
      state.hidden[key] = [...keep];
      if (state.hidden[key].length === 0) {
        delete state.hidden[key];
      }
      save();
      render();
    };
    all.addEventListener("change", () => {
      for (const box of boxes) {
        box.checked = all.checked;
      }
      apply();
    });
    const list = el("div", { class: "filter-list" });
    for (const value of values) {
      const box = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", value, checked: !hidden.has(value) }));
      box.addEventListener("change", () => {
        syncAll();
        apply();
      });
      boxes.push(box);
      list.appendChild(el("label", null, [box, value || "(none)"]));
    }
    syncAll();
    popup = el("div", { class: "filter-popup", role: "dialog" }, [el("label", { class: "select-all" }, [all, "(Select All)"]), list]);
    document.body.appendChild(popup);
    const rect = button.getBoundingClientRect();
    popup.style.left = `${Math.max(0, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 4))}px`;
    popup.style.top = `${rect.bottom + 2}px`;
  }

  document.addEventListener("mousedown", (event) => {
    if (popup && !popup.contains(/** @type {Node} */ (event.target))) {
      closeFilter();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (popup && event.key === "Escape") {
      closeFilter();
    }
  });

  // ---- Header menu: Group By, Columns, Reset Sort ----

  /**
   * The header's right-click menu, as Visual Studio's: Group By (one choice), Columns (each on or off)
   * and Reset Sort. Drawn here rather than as a VS Code menu, so the choices show their check marks.
   *
   * @param {MouseEvent} event
   */
  function openHeaderMenu(event) {
    event.preventDefault();
    closeFilter();
    /** @param {string} text @param {boolean} checked @param {() => void} run @param {string} role */
    const item = (text, checked, run, role) =>
      el(
        "button",
        {
          class: `menu-item${checked ? " checked" : ""}`,
          role,
          "aria-checked": String(checked),
          onclick: () => {
            closeFilter();
            run();
            save();
            render();
          },
        },
        [el("span", { class: "check", "aria-hidden": "true", text: checked ? "✓" : "" }), text],
      );
    const groupItems = [["none", "No Grouping"], ...Object.entries(GROUP_LABELS)].map(([key, label]) =>
      item(label, state.groupBy === key, () => (state.groupBy = key), "menuitemradio"),
    );
    const columnItems = COLUMNS.filter((column) => column.optional).map((column) =>
      item(column.label, Boolean(state.visible[column.key]), () => toggleColumn(column.key), "menuitemcheckbox"),
    );
    // Side by side, so the menu fits a low panel.
    const children = [
      el("div", { class: "menu-columns" }, [
        el("div", { class: "menu-section", role: "group", "aria-label": "Group By" }, [el("div", { class: "menu-heading", text: "Group By" }), ...groupItems]),
        el("div", { class: "menu-section", role: "group", "aria-label": "Columns" }, [el("div", { class: "menu-heading", text: "Columns" }), ...columnItems]),
      ]),
    ];
    if (state.sorts.length > 0) {
      children.push(el("div", { class: "menu-separator" }), item("Reset Sort", false, () => (state.sorts = []), "menuitem"));
    }
    popup = el("div", { class: "filter-popup header-menu", role: "menu" }, children);
    document.body.appendChild(popup);
    popup.style.left = `${Math.max(0, Math.min(event.clientX, window.innerWidth - popup.offsetWidth - 4))}px`;
    popup.style.top = `${Math.max(0, Math.min(event.clientY, window.innerHeight - popup.offsetHeight - 4))}px`;
  }

  /** @param {string} key */
  function toggleColumn(key) {
    state.visible[key] = !state.visible[key];
    if (!state.visible[key]) {
      // A hidden column neither sorts nor filters any more.
      state.sorts = state.sorts.filter((sort) => sort.column !== key);
      delete state.hidden[key];
    }
  }

  headRow.addEventListener("contextmenu", openHeaderMenu);

  // ---- Filtering, order and groups ----
  //
  // A large repository brings tens of thousands of entries, so the work is split by what changes it:
  // what only depends on the entries (each column's sort rank, the search text) is worked out once
  // per batch of entries; the order once per sort; filters, toggles and groups then walk that order;
  // and only the rows on screen are drawn (see Drawing).

  /** Compares as Visual Studio sorts a column: numbers inside text by value, case ignored. */
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  /** The tie-breaker's order of paths, as `localeCompare` without options. */
  const pathCollator = new Intl.Collator();

  /** What depends on the entries alone; dropped when new entries arrive. */
  let derived = newDerived();

  function newDerived() {
    return {
      /** Each column's rank per entry index: comparing two entries compares two numbers. */
      /** @type {Map<string, Float64Array>} */
      ranks: new Map(),
      /** Each entry's searchable text, lower-cased. */
      /** @type {string[] | undefined} */
      searchText: undefined,
      /** The entry indices in the order of `sortKey`. */
      /** @type {number[] | undefined} */
      order: undefined,
      sortKey: "",
    };
  }

  /** @param {Entry} entry @param {string} key */
  function valueOf(entry, key) {
    if (key === "severity") {
      return SEVERITY_NAME[entry.severity];
    }
    return String(/** @type {any} */ (entry)[key] ?? "");
  }

  /**
   * Each entry's rank in a column: equal values (for the collator) share a rank, so sorting by ranks
   * gives the same order as comparing the texts, at the cost of sorting each distinct value once.
   *
   * @param {string} column
   */
  function ranks(column) {
    let result = derived.ranks.get(column);
    if (result) {
      return result;
    }
    result = new Float64Array(entries.length);
    if (column === "severity") {
      entries.forEach((entry, i) => (result[i] = SEVERITY_RANK[entry.severity]));
    } else if (column === "line" || column === "column") {
      entries.forEach((entry, i) => (result[i] = entry[column]));
    } else {
      const compare = column === "\u0000path" ? pathCollator.compare : collator.compare;
      const values = entries.map((entry) => (column === "\u0000path" ? entry.fsPath : valueOf(entry, column)));
      const distinct = [...new Set(values)].sort(compare);
      /** @type {Map<string, number>} */
      const rankOf = new Map();
      let rank = 0;
      distinct.forEach((value, i) => {
        if (i > 0 && compare(distinct[i - 1], value) !== 0) {
          rank++;
        }
        rankOf.set(value, rank);
      });
      values.forEach((value, i) => (result[i] = /** @type {number} */ (rankOf.get(value))));
    }
    derived.ranks.set(column, result);
    return result;
  }

  /**
   * The entry indices in the order the user chose: the extension's (Visual Studio's) order without a
   * sort, otherwise by the sort keys, then by path and line. Kept until the sort or the entries change.
   */
  function sortedOrder() {
    const sortKey = JSON.stringify(state.sorts);
    if (derived.order && derived.sortKey === sortKey) {
      return derived.order;
    }
    const order = entries.map((_, i) => i);
    if (state.sorts.length > 0) {
      const keys = state.sorts.map(({ column, descending }) => ({ rank: ranks(column), sign: descending ? -1 : 1 }));
      const pathRank = ranks("\u0000path");
      const lineRank = ranks("line");
      order.sort((a, b) => {
        for (const { rank, sign } of keys) {
          const result = rank[a] - rank[b];
          if (result !== 0) {
            return sign * result;
          }
        }
        return pathRank[a] - pathRank[b] || lineRank[a] - lineRank[b];
      });
    }
    derived.order = order;
    derived.sortKey = sortKey;
    return order;
  }

  function searchTexts() {
    if (!derived.searchText) {
      derived.searchText = entries.map((entry) =>
        [entry.code, entry.description, entry.project, entry.file, entry.category, entry.tool, entry.path, String(entry.line)].join("\u0001").toLowerCase(),
      );
    }
    return derived.searchText;
  }

  /**
   * A test for the rows scope, search and the column filters leave (all filters but `except`'s): the
   * severity toggles' counts and a column filter's values come from these, as in Visual Studio.
   *
   * @param {string} [except]
   * @returns {(index: number) => boolean}
   */
  function filter(except) {
    const term = state.search.trim().toLowerCase();
    const texts = term ? searchTexts() : [];
    const hidden = Object.entries(state.hidden)
      .filter(([key, values]) => key !== except && values.length > 0)
      .map(([key, values]) => ({ key, values: new Set(values) }));
    const openFiles = new Set(scope.openFiles);
    const changedFiles = new Set(scope.changedFiles);
    /** @param {Entry} entry */
    const inScope = (entry) => {
      switch (state.scope) {
        case "open":
          return openFiles.has(entry.uri);
        case "project":
          return scope.activeProject !== undefined && entry.project === scope.activeProject;
        case "document":
          return entry.uri === scope.activeFile;
        case "changed":
          return changedFiles.has(entry.uri);
        default:
          return true;
      }
    };
    return (index) => {
      const entry = entries[index];
      return (
        inScope(entry) &&
        (!term || texts[index].includes(term)) &&
        hidden.every(({ key, values }) => !values.has(valueOf(entry, key)))
      );
    };
  }

  /** @param {string} [except] */
  function filtered(except) {
    const keep = filter(except);
    return entries.filter((_, i) => keep(i));
  }

  /**
   * The rows in groups, as Visual Studio's Group By: by severity in its order, otherwise by name, with
   * the rows' own order kept inside each group.
   *
   * @param {Entry[]} rows
   * @returns {{ key: string, value: string, rows: Entry[] }[]}
   */
  function groups(rows) {
    /** @type {Map<string, Entry[]>} */
    const byValue = new Map();
    for (const row of rows) {
      const value = valueOf(row, state.groupBy);
      const list = byValue.get(value);
      if (list) {
        list.push(row);
      } else {
        byValue.set(value, [row]);
      }
    }
    const values = [...byValue.keys()];
    if (state.groupBy === "severity") {
      values.sort((a, b) => ["Error", "Warning", "Message"].indexOf(a) - ["Error", "Warning", "Message"].indexOf(b));
    } else {
      // Rows without a value (no project, no code) last, as "(none)".
      values.sort((a, b) => Number(a === "") - Number(b === "") || collator.compare(a, b));
    }
    return values.map((value) => ({ key: `${state.groupBy}:${value}`, value, rows: byValue.get(value) ?? [] }));
  }

  // ---- Drawing ----
  //
  // The table holds only the rows on screen and a few around them, between two spacer rows as tall
  // as the rows above and below: scrolling draws the next ones. `items` is everything the list
  // shows, in order, and `tops` where each item starts.

  /** Heights from main.css (tbody tr, tbody tr.group); measured again after drawing. */
  let entryHeight = 22;
  let groupHeight = 24;
  /** Rows drawn above and below the visible ones, so a fast scroll shows no gap. */
  const OVERSCAN = 20;

  /** @typedef {{ group: { key: string, value: string, rows: Entry[] }, collapsed: boolean }} GroupItem */
  /** @type {(Entry | GroupItem)[]} */
  let items = [];
  /** Where each item starts, and the total height last. */
  /** @type {Float64Array} */
  let tops = new Float64Array(1);
  /** The items drawn, as [first, end). */
  let drawn = { first: 0, end: 0 };
  /** The columns the header was built for. */
  let headerColumns = "";

  /** @param {Entry | GroupItem} item @returns {item is GroupItem} */
  const isGroup = (item) => "group" in item;

  function layout() {
    tops = new Float64Array(items.length + 1);
    for (let i = 0; i < items.length; i++) {
      tops[i + 1] = tops[i] + (isGroup(items[i]) ? groupHeight : entryHeight);
    }
  }

  /** The first item whose bottom is below `y`. @param {number} y */
  function itemAt(y) {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (tops[middle + 1] <= y) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  }

  /** The header's height, which the table's first row starts below. */
  function headerHeight() {
    return headRow.getBoundingClientRect().height || 24;
  }

  /**
   * Draws the items in view (and OVERSCAN around them); `force` draws them again even when the same
   * ones are drawn, after the rows changed.
   *
   * @param {boolean} force
   */
  function drawWindow(force) {
    // Below the sticky header the rows from `scrollTop` on are in view.
    const viewTop = scroller.scrollTop;
    const viewBottom = viewTop + Math.max(scroller.clientHeight - headerHeight(), 200);
    const first = Math.max(0, itemAt(viewTop) - OVERSCAN);
    const end = Math.min(items.length, itemAt(viewBottom) + 1 + OVERSCAN);
    if (!force && first === drawn.first && end === drawn.end) {
      return;
    }
    drawn = { first, end };
    const span = columns().length;
    const fragment = document.createDocumentFragment();
    // The height through the style object, not a style attribute: the webview's CSP blocks those.
    const spacer = (/** @type {number} */ height) => {
      const tr = el("tr", { class: "spacer", "aria-hidden": "true" }, [el("td", { colspan: String(span) })]);
      tr.style.height = `${height}px`;
      return tr;
    };
    if (tops[first] > 0) {
      fragment.appendChild(spacer(tops[first]));
    }
    for (let i = first; i < end; i++) {
      const item = items[i];
      const tr = isGroup(item) ? groupRow(item.group, item.collapsed, span) : row(item);
      tr.setAttribute("aria-rowindex", String(i + 2));
      fragment.appendChild(tr);
    }
    if (tops[items.length] > tops[end]) {
      fragment.appendChild(spacer(tops[items.length] - tops[end]));
    }
    body.replaceChildren(fragment);
    table.setAttribute("aria-rowcount", String(items.length + 1));
    measureRows();
  }

  /** Takes the rows' real heights (a larger font makes them taller) and lays out again if they differ. */
  function measureRows() {
    const entryRow = /** @type {HTMLElement | null} */ (body.querySelector("tr[data-id]"));
    const groupRowEl = /** @type {HTMLElement | null} */ (body.querySelector("tr.group"));
    const entryReal = entryRow ? entryRow.getBoundingClientRect().height : entryHeight;
    const groupReal = groupRowEl ? groupRowEl.getBoundingClientRect().height : groupHeight;
    if ((entryReal > 0 && Math.abs(entryReal - entryHeight) > 0.5) || (groupReal > 0 && Math.abs(groupReal - groupHeight) > 0.5)) {
      entryHeight = entryReal || entryHeight;
      groupHeight = groupReal || groupHeight;
      layout();
      drawWindow(true);
    }
  }

  let scrollFrame = 0;
  scroller.addEventListener("scroll", () => {
    if (!scrollFrame) {
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        drawWindow(false);
      });
    }
  });
  window.addEventListener("resize", () => drawWindow(false));

  /** Builds the header when the columns changed; marks the sort and the filters every time. */
  function updateHeader() {
    const keys = columns()
      .map((column) => column.key)
      .join(",");
    if (keys !== headerColumns) {
      headerColumns = keys;
      buildHeader();
    }
    for (const th of headRow.children) {
      const key = /** @type {HTMLElement} */ (th).dataset.column;
      const index = state.sorts.findIndex((sort) => sort.column === key);
      const sort = state.sorts[index];
      th.setAttribute("aria-sort", sort ? (sort.descending ? "descending" : "ascending") : "none");
      const mark = sort ? `${sort.descending ? "▼" : "▲"}${state.sorts.length > 1 ? index + 1 : ""}` : "";
      /** @type {HTMLElement} */ (th.querySelector(".sort-mark")).textContent = mark;
      th.querySelector(".filter")?.classList.toggle("active", Boolean(key && state.hidden[key]));
    }
  }

  function render() {
    updateHeader();
    const keep = filter();
    const counts = { error: 0, warning: 0, message: 0 };
    /** @type {Entry[]} */
    const rows = [];
    for (const index of sortedOrder()) {
      if (keep(index)) {
        const entry = entries[index];
        counts[entry.severity]++;
        if (state.show[entry.severity]) {
          rows.push(entry);
        }
      }
    }
    for (const severity of /** @type {const} */ (["error", "warning", "message"])) {
      const n = counts[severity];
      const word = `${SEVERITY_NAME[severity]}${n === 1 ? "" : "s"}`;
      const toggle = toggles[severity];
      toggle.replaceChildren(el("span", { class: `icon ${severity}`, "aria-hidden": "true" }), `${n} ${word}`);
      toggle.setAttribute("aria-pressed", String(state.show[severity]));
      toggle.title = `${state.show[severity] ? "Hide" : "Show"} ${word.toLowerCase()}`;
    }
    clearFilters.hidden = Object.keys(state.hidden).length === 0;

    if (state.groupBy === "none") {
      shown = rows;
      items = rows;
    } else {
      shown = [];
      items = [];
      const collapsed = new Set(state.collapsed);
      for (const group of groups(rows)) {
        const isCollapsed = collapsed.has(group.key);
        items.push({ group, collapsed: isCollapsed });
        if (!isCollapsed) {
          for (const entry of group.rows) {
            shown.push(entry);
            items.push(entry);
          }
        }
      }
    }
    if (selected.size > 0) {
      const visible = new Set(shown.map((entry) => entry.id));
      selected = new Set([...selected].filter((id) => visible.has(id)));
    }
    layout();
    drawWindow(true);
    empty.textContent = emptyText();
    empty.hidden = rows.length > 0;
  }

  function emptyText() {
    if (entries.length === 0) {
      return source === "build" ? "No build has reported problems yet." : "No errors, warnings or messages.";
    }
    if (state.scope === "document" && !scope.activeFile) {
      return "No document is open.";
    }
    if (state.scope === "project" && !scope.activeProject) {
      return "The current document belongs to no project.";
    }
    if (state.scope === "changed" && scope.changedFiles.length === 0) {
      return "Git sees no changed documents.";
    }
    return "Nothing matches the scope, the filters or the search.";
  }

  /**
   * A group's header row, as Visual Studio's: "Project: TaskFlow.Domain (3)"; a click folds it.
   *
   * @param {{ key: string, value: string, rows: Entry[] }} group @param {boolean} isCollapsed @param {number} span
   */
  function groupRow({ key, value, rows }, isCollapsed, span) {
    const label = /** @type {Record<string, string>} */ (GROUP_LABELS)[state.groupBy] || state.groupBy;
    const counts = { error: 0, warning: 0, message: 0 };
    for (const entry of rows) {
      counts[entry.severity]++;
    }
    const summary = /** @type {const} */ (["error", "warning", "message"])
      .filter((severity) => counts[severity] > 0)
      .map((severity) => el("span", { class: "group-count" }, [el("span", { class: `icon ${severity}`, "aria-hidden": "true" }), String(counts[severity])]));
    return el(
      "tr",
      {
        class: `group${isCollapsed ? " collapsed" : ""}`,
        "data-group": key,
        "aria-expanded": String(!isCollapsed),
        onclick: () => {
          state.collapsed = isCollapsed ? state.collapsed.filter((k) => k !== key) : [...state.collapsed, key];
          save();
          render();
        },
      },
      [
        el("td", { colspan: String(span) }, [
          el("span", { class: "chevron", "aria-hidden": "true", text: isCollapsed ? "▸" : "▾" }),
          el("span", { class: "group-label" }, [`${label}: `, el("strong", { text: value || "(none)" }), ` (${rows.length})`]),
          ...summary,
        ]),
      ],
    );
  }

  /** @param {Entry} entry */
  function row(entry) {
    const context = {
      webviewSection: "row",
      entryId: entry.id,
      canSuppress: entry.canSuppress,
      hasHelp: Boolean(entry.helpUrl),
      preventDefaultContextMenuItems: true,
    };
    /** @type {Record<string, () => HTMLElement>} */
    const cells = {
      severity: () =>
        el("td", { class: "severity", title: SEVERITY_NAME[entry.severity] + (entry.fromBuild ? " (build)" : "") }, [
          el("span", { class: `icon ${entry.severity}`, "aria-label": SEVERITY_NAME[entry.severity] }),
        ]),
      code: () =>
        el("td", { class: "code" }, [
          entry.helpUrl
            ? el(
                "a",
                {
                  href: "#",
                  title: `Help for ${entry.code}`,
                  onclick: (/** @type {MouseEvent} */ event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    post({ type: "help", id: entry.id });
                  },
                },
                [entry.code],
              )
            : entry.code,
        ]),
      description: () => el("td", { class: "description", title: entry.description }, [entry.description]),
      category: () => el("td", { class: "category", title: entry.category }, [entry.category]),
      project: () => el("td", { class: "project", title: entry.project }, [entry.project]),
      path: () => el("td", { class: "path", title: entry.path }, [entry.path]),
      file: () => el("td", { class: "file", title: entry.fsPath }, [entry.file]),
      line: () => el("td", { class: "line" }, [String(entry.line)]),
      column: () => el("td", { class: "line" }, [String(entry.column)]),
      tool: () => el("td", { class: "tool", title: entry.tool }, [entry.tool]),
    };
    return el(
      "tr",
      {
        class: `${entry.severity}${selected.has(entry.id) ? " selected" : ""}`,
        "data-id": entry.id,
        "aria-selected": String(selected.has(entry.id)),
        "data-vscode-context": JSON.stringify(context),
      },
      columns().map((column) => cells[column.key]()),
    );
  }

  // ---- Selection and keys ----

  function postSelection() {
    for (const tr of body.querySelectorAll("tr[data-id]")) {
      const id = /** @type {HTMLElement} */ (tr).dataset.id || "";
      tr.classList.toggle("selected", selected.has(id));
      tr.setAttribute("aria-selected", String(selected.has(id)));
    }
    post({ type: "selection", ids: [...selected] });
  }

  /** @param {string} id @param {{ shiftKey?: boolean, ctrlKey?: boolean, metaKey?: boolean }} modifiers */
  function select(id, modifiers) {
    if (modifiers.shiftKey && anchor !== undefined) {
      const ids = shown.map((entry) => entry.id);
      const [from, to] = [ids.indexOf(anchor), ids.indexOf(id)].sort((a, b) => a - b);
      selected = new Set(from < 0 ? [id] : ids.slice(from, to + 1));
    } else if (modifiers.ctrlKey || modifiers.metaKey) {
      if (selected.has(id)) {
        selected.delete(id);
      } else {
        selected.add(id);
      }
      anchor = id;
    } else {
      selected = new Set([id]);
      anchor = id;
    }
    postSelection();
  }

  /** Scrolls the row into view; only the rows on screen exist, so it goes by the row's place. @param {string} id */
  function reveal(id) {
    const index = items.findIndex((item) => !isGroup(item) && item.id === id);
    if (index < 0) {
      return;
    }
    const view = scroller.clientHeight - headerHeight();
    if (tops[index] < scroller.scrollTop) {
      scroller.scrollTop = tops[index];
    } else if (tops[index + 1] > scroller.scrollTop + view) {
      scroller.scrollTop = tops[index + 1] - view;
    }
    drawWindow(false);
  }

  /** @param {EventTarget | null} target */
  function rowOf(target) {
    const tr = /** @type {HTMLElement | null} */ (target instanceof Element ? target.closest("tbody tr[data-id]") : null);
    return tr ? tr.dataset.id : undefined;
  }

  /**
   * Visual Studio's next/previous error: selects the row after (or before) the selected one, around
   * at the ends, and opens its location.
   *
   * @param {1 | -1} delta
   */
  function step(delta) {
    if (shown.length === 0) {
      return;
    }
    const ids = shown.map((entry) => entry.id);
    const current = anchor !== undefined ? ids.indexOf(anchor) : -1;
    const next = current < 0 ? (delta > 0 ? 0 : ids.length - 1) : (current + delta + ids.length) % ids.length;
    select(ids[next], {});
    reveal(ids[next]);
    post({ type: "open", id: ids[next], preview: false });
  }

  body.addEventListener("click", (event) => {
    const id = rowOf(event.target);
    if (id !== undefined) {
      select(id, event);
    }
  });
  body.addEventListener("dblclick", (event) => {
    const id = rowOf(event.target);
    if (id !== undefined) {
      post({ type: "open", id, preview: false });
    }
  });
  // A right-click on a row outside the selection selects it, as in Visual Studio, before the menu opens.
  body.addEventListener("contextmenu", (event) => {
    const id = rowOf(event.target);
    if (id !== undefined && !selected.has(id)) {
      select(id, {});
    }
  });
  scroller.addEventListener("keydown", (event) => {
    const ids = shown.map((entry) => entry.id);
    const current = anchor !== undefined ? ids.indexOf(anchor) : -1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.max(0, Math.min(ids.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
      if (ids[next] !== undefined) {
        if (event.shiftKey) {
          select(ids[next], { shiftKey: true });
        } else {
          select(ids[next], {});
        }
        reveal(ids[next]);
      }
    } else if (event.key === "Enter" && anchor !== undefined) {
      event.preventDefault();
      post({ type: "open", id: anchor, preview: false });
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" && selected.size > 0) {
      event.preventDefault();
      post({ type: "copy", ids: shown.filter((entry) => selected.has(entry.id)).map((entry) => entry.id) });
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      selected = new Set(ids);
      postSelection();
    } else if (event.key === "F1" && anchor !== undefined) {
      event.preventDefault();
      post({ type: "help", id: anchor });
    }
  });

  // ---- Host messages ----

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message.type === "entries") {
      entries = /** @type {any} */ (globalThis).CseErrorListPacked.unpackEntries(message.packed);
      // Ranks, search texts and the order belong to the old entries.
      derived = newDerived();
      source = message.source;
      sourceSelect.value = source;
      render();
    } else if (message.type === "scope") {
      scope = message;
      const project = scopeSelect.querySelector('option[value="project"]');
      const documentOption = scopeSelect.querySelector('option[value="document"]');
      if (project) project.textContent = scope.activeProject ? `Current Project (${scope.activeProject})` : "Current Project";
      if (documentOption) documentOption.textContent = scope.activeFileName ? `Current Document (${scope.activeFileName})` : "Current Document";
      if (state.scope !== "solution") {
        render();
      }
    } else if (message.type === "step") {
      step(message.delta);
    }
  });

  const app = /** @type {HTMLElement} */ (document.getElementById("app"));
  app.removeAttribute("aria-busy");
  app.replaceChildren(toolbar, scroller, empty);
  render();
  post({ type: "ready" });
})();
