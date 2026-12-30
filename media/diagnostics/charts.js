// @ts-check
// The numbers behind the curves: scales and points, without a page.

(function () {
  "use strict";

  /** The chart's own units; the page stretches them to its size. */
  const WIDTH = 1000;
  const HEIGHT = 100;
  /** A short run does not fill the width, so the curve does not race. */
  const MIN_SECONDS = 60;

  /**
   * The next round number that has room for `value`.
   *
   * @param {number} value
   * @param {number} least
   */
  function ceiling(value, least) {
    if (value <= least) {
      return least;
    }
    const power = 10 ** Math.floor(Math.log10(value));
    return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((n) => n * power).find((n) => n >= value) ?? value;
  }

  /** @param {number} count */
  const seconds = (count) => Math.max(MIN_SECONDS, count - 1);

  /**
   * @param {number} index
   * @param {number} count
   */
  const x = (index, count) => (index / seconds(count)) * WIDTH;

  /**
   * The points of a curve, as an SVG polyline takes them.
   *
   * @param {number[]} values
   * @param {number} max
   */
  function points(values, max) {
    return values.map((value, i) => `${x(i, values.length).toFixed(1)},${(HEIGHT - (value / max) * HEIGHT).toFixed(1)}`).join(" ");
  }

  /**
   * The sample under the pointer, or undefined to the right of the last one.
   *
   * @param {number} fraction  of the width, 0 to 1
   * @param {number} count
   */
  function indexAt(fraction, count) {
    const index = Math.round(fraction * seconds(count));
    return index >= 0 && index < count ? index : undefined;
  }

  /** @param {number} total */
  function clock(total) {
    const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
  }

  // @ts-ignore
  globalThis.CseCharts = { WIDTH, HEIGHT, ceiling, x, points, indexAt, clock };
})();
