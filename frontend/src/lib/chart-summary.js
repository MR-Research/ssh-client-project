/**
 * src/lib/chart-summary.js — pure helpers for the R4 item-9 summary donut
 * (the "All commands" / unpinned view of the Run Detail chart panel).
 *
 * The quartet is { expected, received, succeeded, failed } — each a number
 * or null/undefined (e.g. live runs have no `expected` until the backend
 * knows the pair count). `summaryQuartet` drops null/undefined entries
 * (canonical order preserved); `summaryPieSpec` turns the remainder into a
 * ready-to-plot pie spec: { labels, series, colors, empty }.
 *
 * Colors reuse the STYLE.md §4 palette (theme.js): Expected #0d6efd,
 * Received #6610f2, Succeeded SUCCESS_COLOR #198754, Failed ERROR_COLOR
 * #dc3545. `colors.length === labels.length` always; `empty` is true when
 * there are no positive slices (all present values ≤ 0, or all null).
 */
import { PALETTE, ERROR_COLOR, SUCCESS_COLOR } from './theme.js';

/** Canonical quartet slice order + display labels + colors. */
const SLICES = [
  ['expected', 'Expected', PALETTE[0]],
  ['received', 'Received', PALETTE[1]],
  ['succeeded', 'Succeeded', SUCCESS_COLOR],
  ['failed', 'Failed', ERROR_COLOR]
];

const QUARTET_KEYS = SLICES.map(([key]) => key);

/**
 * Drop null/undefined (and non-finite) quartet entries.
 * @param {{expected?:number|null, received?:number|null,
 *          succeeded?:number|null, failed?:number|null}} [q]
 * @returns {object} only the present, finite entries (canonical order)
 */
export function summaryQuartet(q = {}) {
  const out = {};
  for (const key of QUARTET_KEYS) {
    const v = q[key];
    if (v != null && Number.isFinite(v)) out[key] = v;
  }
  return out;
}

/**
 * Pie spec for the summary donut.
 * @returns {{labels: string[], series: number[], colors: string[], empty: boolean}}
 *   labels/series/colors are aligned per present slice (Expected → Received
 *   → Succeeded → Failed); `empty: true` when every present slice is ≤ 0
 *   (or nothing is present) — the chart panel renders a placeholder then.
 */
export function summaryPieSpec(q = {}) {
  const quartet = summaryQuartet(q);
  const labels = [];
  const series = [];
  const colors = [];
  for (const [key, label, color] of SLICES) {
    if (!Object.prototype.hasOwnProperty.call(quartet, key)) continue;
    labels.push(label);
    series.push(quartet[key]);
    colors.push(color);
  }
  const empty = series.length === 0 || series.every(v => v <= 0);
  return { labels, series, colors, empty };
}
