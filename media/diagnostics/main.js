// @ts-check
// The Diagnostics window: two charts over the same time. The host sends the whole run when something
// about it changes, and one sample per second in between.

(function () {
  "use strict";

  // @ts-ignore
  const { el, post, byId } = window.CseDom;
  // @ts-ignore
  const { WIDTH, HEIGHT, ceiling, x, points, indexAt, clock } = globalThis.CseCharts;

  /** @type {{ name: string, status: string, samples: any[], breaks: number[] } | undefined} */
  let run;
  /** The sample under the pointer. @type {number | undefined} */
  let hovered;

  const STATUS = {
    waiting: "Waiting for the program…",
    running: "",
    paused: "Paused",
    ended: "Ended",
    unavailable: "This program reports no diagnostics.",
  };

  const megabytes = (/** @type {number} */ value) => `${value < 10 ? value.toFixed(1) : Math.round(value)} MB`;
  const percent = (/** @type {number} */ value) => `${value > 0 && value < 10 ? value.toFixed(1) : Math.round(value)} %`;

  /**
   * @param {string} tag
   * @param {Record<string, any>} attributes
   */
  function svg(tag, attributes) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) {
      node.setAttribute(name, String(value));
    }
    return node;
  }

  /**
   * @param {string} title
   * @param {Array<{ key: string, label: string }>} curves
   * @param {(value: number) => string} format
   * @param {number} least  the smallest scale
   * @param {boolean} collections  whether garbage collections are marked
   */
  function chart(title, curves, format, least, collections) {
    const drawing = svg("svg", { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: "none", role: "img" });
    const scale = el("span", { class: "scale" });
    const values = curves.map(() => el("span", { class: "value" }));
    const legend = el(
      "div",
      { class: "legend" },
      curves.map((curve, i) => el("span", { class: `key ${curve.key}` }, [`${curve.label} `, values[i]])),
    );
    const plot = el("div", { class: "plot" }, [drawing, scale]);
    plot.addEventListener("mousemove", (/** @type {MouseEvent} */ event) => {
      const box = plot.getBoundingClientRect();
      hovered = run && indexAt((event.clientX - box.left) / box.width, run.samples.length);
      draw();
    });
    plot.addEventListener("mouseleave", () => {
      hovered = undefined;
      draw();
    });
    const element = el("section", {}, [el("div", { class: "head" }, [el("h2", { text: title }), legend]), plot]);
    return {
      element,
      draw() {
        const samples = run ? run.samples : [];
        const count = samples.length;
        const max = ceiling(Math.max(0, ...curves.flatMap((curve) => samples.map((s) => s[curve.key]))) * 1.1, least);
        const shown = samples[hovered ?? count - 1];
        const line = (/** @type {number} */ at, /** @type {string} */ name, top = 0) =>
          svg("line", { class: name, x1: x(at, count), x2: x(at, count), y1: top, y2: HEIGHT });
        drawing.replaceChildren(
          ...(collections
            ? samples.flatMap((s, i) => (s.fullCollections > 0 ? [line(i, "full")] : s.collections > 0 ? [line(i, "collection", HEIGHT * 0.88)] : []))
            : []),
          ...(run ? run.breaks : []).map((at) => line(Math.max(0, at - 1), "break")),
          ...curves.map((curve) => svg("polyline", { class: curve.key, points: points(samples.map((s) => s[curve.key]), max) })),
          ...(hovered === undefined ? [] : [line(hovered, "pointer")]),
        );
        drawing.setAttribute("aria-label", shown ? `${title}: ${curves.map((c) => `${c.label} ${format(shown[c.key])}`).join(", ")}` : title);
        scale.textContent = count > 0 ? format(max) : "";
        curves.forEach((curve, i) => (values[i].textContent = shown ? format(shown[curve.key]) : "–"));
      },
    };
  }

  const name = el("span", { class: "name" });
  const time = el("span", { class: "time" });
  const status = el("span", { class: "status", "aria-live": "polite" });
  const charts = [
    chart("Memory", [{ key: "memory", label: "Process" }, { key: "heap", label: "Objects" }], megabytes, 10, true),
    chart("CPU", [{ key: "cpu", label: "All cores" }], percent, 10, false),
  ];
  const collections = el("div", { class: "note" });
  // @ts-ignore
  const snapshots = window.CseSnapshots();
  const openOnStart = el("input", { type: "checkbox", id: "openOnStart" });
  openOnStart.addEventListener("change", () => post({ type: "openOnStart", value: openOnStart.checked }));

  const empty = el("p", { class: "empty", text: "Start debugging with F5 to see the memory and CPU use of your program." });
  const content = el("div", { class: "content" }, [
    el("div", { class: "title" }, [name, status, time]),
    ...charts.map((c) => c.element),
    collections,
  ]);
  const app = byId("app");
  app.replaceChildren(
    empty,
    content,
    el("label", { class: "option", for: "openOnStart" }, [openOnStart, " Open when debugging starts"]),
    snapshots.element,
  );
  app.removeAttribute("aria-busy");

  function draw() {
    empty.classList.toggle("hidden", run !== undefined);
    content.classList.toggle("hidden", run === undefined);
    snapshots.element.classList.toggle("hidden", run === undefined);
    if (!run) {
      return;
    }
    const count = run.samples.length;
    name.textContent = run.name;
    time.textContent = clock(hovered ?? Math.max(0, count - 1));
    status.textContent = STATUS[/** @type {keyof typeof STATUS} */ (run.status)];
    charts.forEach((c) => c.draw());
    snapshots.setStatus(run.status);
    const total = run.samples.reduce((sum, s) => sum + s.collections, 0);
    const full = run.samples.reduce((sum, s) => sum + s.fullCollections, 0);
    collections.textContent = `Garbage collections: ${total}, ${full} of them full (tall lines)`;
  }

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message.type === "state") {
      run = message.run;
      openOnStart.checked = message.openOnStart;
    } else if (message.type === "snapshots") {
      snapshots.show(message);
      return;
    } else if (message.type === "sample" && run) {
      run.samples.push(message.sample);
    }
    draw();
  });
  draw();
  post({ type: "ready" });
})();
