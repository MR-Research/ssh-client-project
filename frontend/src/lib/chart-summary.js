/**
 * src/lib/chart-summary.js — pure helpers for the R4 item-9 summary donut
 * (the "All commands" / unpinned view of the Run Detail chart panel).
 *
 * R5-3: the donut has exactly THREE slices — Received, Succeeded, Failed.
 * Expected is a KPI/manifest concept only — never a pie slice. (RunDetail's
 * call site still passes the 4-key { expected, received, succeeded, failed }
 * object — each a number or null/undefined; `summaryQuartet` keeps the
 * export name but now drops non-pie keys as unknown, and null/undefined
 * entries among the pie keys; canonical order preserved.) `summaryPieSpec`
 * turns the remainder into a ready-to-plot pie spec:
 * { labels, series, colors, empty }.
 *
 * Colors reuse the STYLE.md §4 palette (theme.js): Received PALETTE[1]
 * #6610f2, Succeeded SUCCESS_COLOR #198754, Failed ERROR_COLOR #dc3545
 * (named colors retained — #0d6efd is NOT re-indexed into the donut).
 * `colors.length === labels.length` always; `empty` is true when there are
 * no positive slices (all present values ≤ 0, or all null).
 */
import { PALETTE, ERROR_COLOR, SUCCESS_COLOR } from './theme.js';

/** Canonical pie slice order + display labels + colors (3 slices — R5-3). */
const PIE_SLICES = [
  ['received', 'Received', PALETTE[1]],
  ['succeeded', 'Succeeded', SUCCESS_COLOR],
  ['failed', 'Failed', ERROR_COLOR]
];

const PIE_KEYS = PIE_SLICES.map(([key]) => key);

/**
 * Reduce the caller's summary object to the three plotted donut keys
 * (R5-3: Received, Succeeded, Failed). Export name kept for the unchanged
 * RunDetail call site — non-pie keys (notably `expected`, a KPI/manifest
 * concept) fall out as unknown keys and are dropped here, along with
 * null/undefined (and non-finite) values. The KPI cards still display
 * Expected from the raw values; only the donut loses it.
 * @param {{expected?:number|null, received?:number|null,
 *          succeeded?:number|null, failed?:number|null}} [q]
 * @returns {object} only the present, finite pie keys (canonical order)
 */
export function summaryQuartet(q = {}) {
  const out = {};
  for (const key of PIE_KEYS) {
    const v = q[key];
    if (v != null && Number.isFinite(v)) out[key] = v;
  }
  return out;
}

/**
 * Pie spec for the summary donut.
 * @returns {{labels: string[], series: number[], colors: string[], empty: boolean}}
 *   labels/series/colors are aligned per present slice (Received → Succeeded
 *   → Failed — 3 slices; Expected never plots); `empty: true` when every
 *   present slice is ≤ 0 (or nothing is present) — the chart panel renders
 *   a placeholder then.
 */
export function summaryPieSpec(q = {}) {
  const quartet = summaryQuartet(q);
  const labels = [];
  const series = [];
  const colors = [];
  for (const [key, label, color] of PIE_SLICES) {
    if (!Object.prototype.hasOwnProperty.call(quartet, key)) continue;
    labels.push(label);
    series.push(quartet[key]);
    colors.push(color);
  }
  const empty = series.length === 0 || series.every(v => v <= 0);
  return { labels, series, colors, empty };
}
