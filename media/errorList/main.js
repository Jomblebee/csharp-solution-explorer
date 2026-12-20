// @ts-check
// The Error List webview: Visual Studio's Error List as a table. The extension side
// (src/errorList/errorListView.ts) sends the rows of the chosen source and what the scopes need;
// this side filters (scope, severity toggles, search, column filters), sorts and draws, and keeps
// the user's choices in the webview state, so they survive a reload.

(function () {
  "use strict";

  const { el, post, debounce, getState, setState } = window.CseDom;

  /** @typedef {{ id: string, severity: "error" | "warning" | "message", code: string, helpUrl?: string, description: string, project: string, file: string, fsPath: string, uri: string, line: number, column: number, fromBuild: boolean, canSuppress: boolean }} Entry */
  /** @typedef {"code" | "description" | "project" | "file" | "line" | "severity"} Column */

  const COLUMNS = /** @type {const} */ ([
    { key: "severity", label: "", width: 28, sortable: true, filterable: false },
    { key: "code", label: "Code", width: 90, sortable: true, filterable: true },
    // No width of its own: Description takes the room the others leave, as in Visual Studio.
    { key: "description", label: "Description", width: 0, sortable: true, filterable: false },
    { key: "project", label: "Project", width: 170, sortable: true, filterable: true },
    { key: "file", label: "File", width: 180, sortable: true, filterable: true },
    { key: "line", label: "Line", width: 60, sortable: true, filterable: false },
  ]);
  const SEVERITY_RANK = { error: 0, warning: 1, message: 2 };
  const SEVERITY_NAME = { error: "Error", warning: "Warning", message: "Message" };
  const SCOPES = [
    ["solution", "Entire Solution"],
    ["open", "Open Documents"],
    ["project", "Current Project"],
    ["document", "Current Document"],
  ];
  const SOURCES = [
    ["all", "Build + IntelliSense"],
    ["build", "Build Only"],
    ["live", "IntelliSense Only"],
  ];

  const saved = getState() || {};
  const state = {
    scope: saved.scope || "solution",
    show: saved.show || { error: true, warning: true, message: true },
    search: saved.search || "",
    /** @type {{ column: Column, descending: boolean } | null} */
    sort: saved.sort || null,
    /** Values hidden by a column filter, per column: new values show up, like Visual Studio's filters. */
    /** @type {Record<string, string[]>} */
    hidden: saved.hidden || {},
    /** @type {Record<string, number>} */
    widths: saved.widths || {},
  };
  /** @type {Entry[]} */
  let entries = [];
  let source = "all";
  /** @type {{ activeFile?: string, activeFileName?: string, activeProject?: string, openFiles: string[] }} */
  let scope = { openFiles: [] };
  /** @type {Entry[]} */
  let shown = [];
  /** @type {Set<string>} */
  let selected = new Set();
  /** @type {string | undefined} */
  let anchor;

  function save() {
    setState({ scope: state.scope, show: state.show, search: state.search, sort: state.sort, hidden: state.hidden, widths: state.widths });
  }

  // ---- Toolbar ----

  const scopeSelect = /** @type {HTMLSelectElement} */ (
    el(
      "select",
      { class: "scope", title: "Which files the list shows", "aria-label": "Scope", onchange: () => { state.scope = scopeSelect.value; save(); render(); } },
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
    el("button", {
      class: "clear-filters",
      title: "Show the values every column filter hides",
      onclick: () => {
        state.hidden = {};
        save();
        render();
      },
    }, ["Clear filters"])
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

  for (const column of COLUMNS) {
    const sortMark = el("span", { class: "sort-mark", "aria-hidden": "true" });
    const children = [el("span", { class: "label", text: column.label }), sortMark];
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
    const th = el("th", {
      scope: "col",
      "data-column": column.key,
      title: column.key === "severity" ? "Severity" : undefined,
      onclick: () => sortBy(/** @type {Column} */ (column.key)),
    }, children);
    headRow.appendChild(th);
    colgroup.appendChild(el("col", { "data-column": column.key }));
  }

  /** Description below this keeps the table from squeezing it away in a narrow panel. */
  const MIN_DESCRIPTION = 200;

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

  /** @param {Column} column */
  function sortBy(column) {
    if (state.sort && state.sort.column === column) {
      // Ascending, descending, then back to Visual Studio's default order.
      state.sort = state.sort.descending ? null : { column, descending: true };
    } else {
      state.sort = { column, descending: false };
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
    popup.style.left = `${Math.min(rect.left, window.innerWidth - popup.offsetWidth - 4)}px`;
    popup.style.top = `${rect.bottom + 2}px`;
  }

  document.addEventListener("mousedown", (event) => {
    if (popup && !popup.contains(/** @type {Node} */ (event.target))) {
      closeFilter();
    }
  });

  // ---- Filtering and order ----

  /** @param {Entry} entry @param {string} key */
  function valueOf(entry, key) {
    return key === "line" ? String(entry.line) : String(/** @type {any} */ (entry)[key] ?? "");
  }

  /** @param {Entry} entry */
  function inScope(entry) {
    switch (state.scope) {
      case "open":
        return scope.openFiles.includes(entry.uri);
      case "project":
        return scope.activeProject !== undefined && entry.project === scope.activeProject;
      case "document":
        return entry.uri === scope.activeFile;
      default:
        return true;
    }
  }

  /** @param {Entry} entry */
  function matchesSearch(entry) {
    const term = state.search.trim().toLowerCase();
    if (!term) {
      return true;
    }
    return [entry.code, entry.description, entry.project, entry.file, String(entry.line)].some((text) => text.toLowerCase().includes(term));
  }

  /**
   * The rows scope, search and the column filters leave (all filters but `except`'s): the severity
   * toggles' counts and a column filter's values come from these, as in Visual Studio.
   *
   * @param {string} [except]
   */
  function filtered(except) {
    return entries.filter(
      (entry) =>
        inScope(entry) &&
        matchesSearch(entry) &&
        Object.entries(state.hidden).every(([key, values]) => key === except || !values.includes(valueOf(entry, key))),
    );
  }

  /** @param {Entry} a @param {Entry} b */
  function compare(a, b) {
    if (!state.sort) {
      return 0; // the extension's order: Visual Studio's default
    }
    const { column, descending } = state.sort;
    let result;
    if (column === "line") {
      result = a.line - b.line;
    } else if (column === "severity") {
      result = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    } else {
      result = valueOf(a, column).localeCompare(valueOf(b, column), undefined, { numeric: true, sensitivity: "base" });
    }
    result = result || a.fsPath.localeCompare(b.fsPath) || a.line - b.line;
    return descending ? -result : result;
  }

  // ---- Drawing ----

  function render() {
    const candidates = filtered();
    const counts = { error: 0, warning: 0, message: 0 };
    for (const entry of candidates) {
      counts[entry.severity]++;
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
    for (const th of headRow.children) {
      const key = /** @type {HTMLElement} */ (th).dataset.column;
      const sorted = state.sort && state.sort.column === key;
      th.setAttribute("aria-sort", sorted ? (state.sort?.descending ? "descending" : "ascending") : "none");
      /** @type {HTMLElement} */ (th.querySelector(".sort-mark")).textContent = sorted ? (state.sort?.descending ? "▼" : "▲") : "";
      th.querySelector(".filter")?.classList.toggle("active", Boolean(key && state.hidden[key]));
    }

    shown = candidates.filter((entry) => state.show[entry.severity]);
    if (state.sort) {
      shown = [...shown].sort(compare);
    }
    const visible = new Set(shown.map((entry) => entry.id));
    selected = new Set([...selected].filter((id) => visible.has(id)));

    const fragment = document.createDocumentFragment();
    for (const entry of shown) {
      fragment.appendChild(row(entry));
    }
    body.replaceChildren(fragment);
    empty.textContent = emptyText();
    empty.hidden = shown.length > 0;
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
    return "Nothing matches the scope, the filters or the search.";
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
    const code = entry.helpUrl
      ? el("a", {
          href: "#",
          title: `Help for ${entry.code}`,
          onclick: (/** @type {MouseEvent} */ event) => {
            event.preventDefault();
            event.stopPropagation();
            post({ type: "help", id: entry.id });
          },
        }, [entry.code])
      : entry.code;
    const tr = el("tr", {
      class: `${entry.severity}${selected.has(entry.id) ? " selected" : ""}`,
      "data-id": entry.id,
      "aria-selected": String(selected.has(entry.id)),
      "data-vscode-context": JSON.stringify(context),
    }, [
      el("td", { class: "severity", title: SEVERITY_NAME[entry.severity] + (entry.fromBuild ? " (build)" : "") }, [
        el("span", { class: `icon ${entry.severity}`, "aria-label": SEVERITY_NAME[entry.severity] }),
      ]),
      el("td", { class: "code" }, [code]),
      el("td", { class: "description", title: entry.description }, [entry.description]),
      el("td", { class: "project", title: entry.project }, [entry.project]),
      el("td", { class: "file", title: entry.fsPath }, [entry.file]),
      el("td", { class: "line" }, [String(entry.line)]),
    ]);
    return tr;
  }

  // ---- Selection and keys ----

  function postSelection() {
    for (const tr of body.children) {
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

  /** @param {EventTarget | null} target */
  function rowOf(target) {
    const tr = /** @type {HTMLElement | null} */ (target instanceof Element ? target.closest("tbody tr") : null);
    return tr ? tr.dataset.id : undefined;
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
        select(ids[next], event.shiftKey ? { shiftKey: true } : {});
        if (!event.shiftKey) {
          anchor = ids[next];
        }
        body.children[next]?.scrollIntoView({ block: "nearest" });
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
      entries = message.entries;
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
    }
  });

  const app = /** @type {HTMLElement} */ (document.getElementById("app"));
  app.removeAttribute("aria-busy");
  app.replaceChildren(toolbar, scroller, empty);
  applyWidths();
  render();
  post({ type: "ready" });
})();
