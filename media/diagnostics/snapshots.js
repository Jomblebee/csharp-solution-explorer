// @ts-check
// The snapshots of the Diagnostics window: which types take the memory, and what grew since the last one.

(function () {
  "use strict";

  // @ts-ignore
  const { el, post } = window.CseDom;
  // @ts-ignore
  const { clock, bytes, change, rows } = globalThis.CseCharts;

  /** More rows than anyone reads; the filter finds the others. */
  const MAX_ROWS = 200;

  /** @typedef {{ name: string, shortName: string, count: number, size: number, change?: number }} Type */
  /** @typedef {{ number: number, at: number, count: number, size: number, change?: number, types: Type[] }} Snapshot */

  const COLUMNS = [
    { key: "name", label: "Type" },
    { key: "count", label: "Objects" },
    { key: "size", label: "Size" },
    { key: "change", label: "Change" },
  ];

  // @ts-ignore
  window.CseSnapshots = function () {
    /** @type {Snapshot[]} */
    let snapshots = [];
    /** The number of the one whose types are shown. @type {number | undefined} */
    let selected;
    let column = "size";
    let status = "waiting";
    let taking = false;

    const take = el("button", { type: "button", text: "Take snapshot" });
    take.addEventListener("click", () => post({ type: "snapshot" }));
    const hint = el("div", { class: "note", "aria-live": "polite" });
    const error = el("div", { class: "error", role: "alert" });
    const list = el("div", { class: "snapshots", role: "group", "aria-label": "Snapshots" });
    const filter = el("input", { type: "search", placeholder: "Filter types, e.g. your namespace", "aria-label": "Filter types" });
    filter.addEventListener("input", drawTypes);
    const head = el("tr");
    const body = el("tbody");
    const more = el("div", { class: "note" });
    const types = el("div", { class: "snapshots" }, [filter, el("table", {}, [el("thead", {}, [head]), body]), more]);
    const element = el("section", { class: "snapshots" }, [
      el("div", { class: "head" }, [el("h2", { text: "Memory snapshots" }), take]),
      hint,
      error,
      list,
      types,
    ]);

    function drawButton() {
      take.disabled = taking || status !== "running";
      hint.textContent = taking
        ? "Taking a snapshot…"
        : status === "paused"
          ? "Continue the program to take a snapshot."
          : snapshots.length === 0 && status === "running"
            ? "A snapshot lists which objects take the memory. Take a second one later to see what grew."
            : "";
      hint.classList.toggle("hidden", hint.textContent === "");
    }

    function drawList() {
      list.replaceChildren(
        ...snapshots.map((snapshot) => {
          const objects = `${snapshot.count.toLocaleString("en-US")} objects`;
          const compared = snapshot.change !== undefined;
          const row = el("button", { type: "button", class: compared ? "taken compared" : "taken", title: objects, "aria-pressed": String(snapshot.number === selected) }, [
            el("span", { text: `#${snapshot.number}` }),
            el("span", { text: clock(snapshot.at) }),
            el("span", { class: "objects" }, [el("span", { class: "count", text: objects })]),
            el("span", { text: bytes(snapshot.size) }),
            compared ? el("span", { text: change(snapshot.change) }) : null,
          ]);
          row.addEventListener("click", () => select(snapshot));
          return row;
        }),
      );
    }

    /** @param {Snapshot} snapshot */
    function select(snapshot) {
      selected = snapshot.number;
      // What grew is the question from the second one on.
      column = snapshot.change === undefined ? "size" : "change";
      drawList();
      drawTypes();
    }

    function drawTypes() {
      const snapshot = snapshots.find((s) => s.number === selected);
      types.classList.toggle("hidden", !snapshot);
      if (!snapshot) {
        return;
      }
      types.classList.toggle("compared", snapshot.change !== undefined);
      const columns = COLUMNS.filter(({ key }) => key !== "change" || snapshot.change !== undefined);
      head.replaceChildren(
        ...columns.map(({ key, label }) => {
          const button = el("button", { type: "button", text: label });
          button.addEventListener("click", () => {
            column = key;
            drawTypes();
          });
          const sort = key !== column ? "none" : key === "name" ? "ascending" : "descending";
          return el("th", { scope: "col", class: key === "name" ? "" : `number ${key}`, "aria-sort": sort }, [button]);
        }),
      );
      /** @type {Type[]} */
      const found = rows(snapshot.types, filter.value, column);
      body.replaceChildren(
        ...found.slice(0, MAX_ROWS).map((type) =>
          el(
            "tr",
            {},
            columns.map(({ key }) =>
              key === "name"
                ? el("td", { text: type.shortName, title: type.name })
                : el("td", {
                    class: `number ${key}`,
                    text: key === "count" ? type.count.toLocaleString("en-US") : key === "size" ? bytes(type.size) : change(type.change ?? 0),
                  }),
            ),
          ),
        ),
      );
      more.textContent =
        found.length > MAX_ROWS ? `${MAX_ROWS} of ${found.length.toLocaleString("en-US")} types. Filter to find the others.` : found.length === 0 ? "No such type." : "";
      more.classList.toggle("hidden", more.textContent === "");
    }

    return {
      element,
      /** @param {{ snapshots: Snapshot[], taking: boolean, error?: string }} message */
      show(message) {
        const last = snapshots.at(-1)?.number;
        snapshots = message.snapshots;
        taking = message.taking;
        error.textContent = message.error ?? "";
        error.classList.toggle("hidden", !message.error);
        const newest = snapshots.at(-1);
        if (newest && (newest.number !== last || !snapshots.some((s) => s.number === selected))) {
          select(newest);
        } else {
          drawList();
          drawTypes();
        }
        drawButton();
      },
      /** @param {string} value */
      setStatus(value) {
        status = value;
        drawButton();
      },
    };
  };
})();
